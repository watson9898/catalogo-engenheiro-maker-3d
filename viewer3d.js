import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const gltfLoader = new GLTFLoader();
const modelCache = new Map();

function playSnapSound(isScrew = false) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!window._em3dAC) window._em3dAC = new AC();
    const ctx = window._em3dAC;
    if (ctx.state === "suspended") ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isScrew ? "triangle" : "sine";
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(isScrew ? 260 : 540, now);
    osc.frequency.exponentialRampToValueAtTime(isScrew ? 640 : 210, now + (isScrew ? 0.14 : 0.065));
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isScrew ? 0.16 : 0.08));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (isScrew ? 0.17 : 0.09));
  } catch (_) {}
  try {
    if (navigator.vibrate) navigator.vibrate(isScrew ? [18, 25, 22] : 22);
  } catch (_) {}
}

function playVictoryChord() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!window._em3dAC) window._em3dAC = new AC();
    const ctx = window._em3dAC;
    if (ctx.state === "suspended") ctx.resume();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + i * 0.07);
      gain.gain.setValueAtTime(0.08, now + i * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.3);
    });
    if (navigator.vibrate) navigator.vibrate([30, 40, 30, 40, 60]);
  } catch (_) {}
}

function loadGltfRaw(url) {
  if (modelCache.has(url)) return modelCache.get(url);
  const p = new Promise((resolve, reject) => {
    gltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
  });
  modelCache.set(url, p);
  return p;
}

export class ModalViewer {
  constructor(canvas, loaderEl) {
    this.canvas = canvas;
    this.loaderEl = loaderEl;
    this.active = false;
    this.autoSpin = true;
    this.isMultipart = false;
    this.parts = [];
    this.selectedIdx = -1;
    this.onAssemblyChange = null;
    this._pulseTime = 0;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 50);
    this.camera.position.set(0, 0.45, 3.8);

    this.scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x1b2030, 1.38));
    const key = new THREE.DirectionalLight(0xffffff, 1.85);
    key.position.set(2.8, 4.2, 3.4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff9b6a, 0.88);
    rim.position.set(-2.8, 2.2, -2.6);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0x88b4ff, 0.65);
    fill.position.set(-2.2, -0.5, 2.2);
    this.scene.add(fill);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.5, 48),
      new THREE.MeshStandardMaterial({ color: 0x131826, roughness: 0.85, metalness: 0.1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.98;
    this.scene.add(floor);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 7.5;

    this.singleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#23262e"),
      roughness: 0.42,
      metalness: 0.08,
    });

    // Direct 3D Tap: 1st tap selects & highlights piece, tap on selected floating piece snaps it in!
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._downPos = null;
    canvas.addEventListener("pointerdown", (e) => {
      this._downPos = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!this.isMultipart || !this._downPos) return;
      const dist = Math.hypot(e.clientX - this._downPos.x, e.clientY - this._downPos.y);
      this._downPos = null;
      if (dist > 8) return;
      const rect = canvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.parts.map((p) => p.mesh), true);
      if (hits.length > 0) {
        const obj = hits[0].object;
        const idx = this.parts.findIndex((p) => p.mesh === obj || p.mesh.getObjectById(obj.id));
        if (idx >= 0) {
          if (this.parts[idx].target > 0.5) {
            if (this.selectedIdx === idx) {
              this.snapPart(idx);
            } else {
              this.selectPart(idx);
            }
          } else {
            this.selectPart(idx);
          }
        }
      }
    });

    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);
    this._loop();
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  async open(produto, colorHex = "#23262e") {
    this.active = true;
    this.autoSpin = true;
    this.isMultipart = Boolean(produto.montavel && produto.pecas && produto.pecas.length > 1);
    this.parts = [];
    this.selectedIdx = -1;
    this.loaderEl.hidden = false;
    this.loaderEl.textContent = "Carregando modelo 3D...";
    requestAnimationFrame(() => this.resize());

    while (this.rootGroup.children.length) {
      this.rootGroup.remove(this.rootGroup.children[0]);
    }

    try {
      const raw = await loadGltfRaw(produto.modelo_3d);
      const clone = raw.clone(true);

      if (this.isMultipart) {
        this.rootGroup.add(clone);
        for (const meta of produto.pecas) {
          const obj = clone.getObjectByName(meta.node);
          if (!obj) continue;
          obj.traverse((ch) => {
            if (ch.isMesh && ch.material) ch.material = ch.material.clone();
          });
          this.parts.push({
            mesh: obj,
            meta,
            basePos: obj.position.clone(),
            offset: new THREE.Vector3(meta.offset[0], meta.offset[1], meta.offset[2]),
            progress: 1.0,
            target: 1.0,
            flash: 0,
          });
        }
        this.selectedIdx = this.parts.length > 0 ? 0 : -1;
        this._applyPartTransforms();
        this.camera.position.set(1.5, 0.85, 4.5);
        this.controls.target.set(0, 0.1, 0);
      } else {
        const box = new THREE.Box3().setFromObject(clone);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        clone.position.sub(center);
        clone.scale.setScalar(1.75 / maxDim);
        this.singleMat.color.set(colorHex);
        clone.traverse((ch) => {
          if (ch.isMesh) ch.material = this.singleMat;
        });
        this.rootGroup.add(clone);
        this.camera.position.set(0, 0.4, 3.3);
        this.controls.target.set(0, 0, 0);
      }

      this.controls.update();
      this.loaderEl.hidden = true;
      this.resize();
      this._emitAssemblyState();
    } catch (err) {
      console.error("Erro ao carregar 3D:", err);
      this.loaderEl.textContent = "Não foi possível carregar o 3D.";
    }
  }

  close() {
    this.active = false;
  }

  setColor(hex) {
    if (!this.isMultipart) this.singleMat.color.set(hex);
  }

  resetCamera() {
    this.rootGroup.rotation.set(0, 0, 0);
    if (this.isMultipart) {
      this.camera.position.set(1.5, 0.85, 4.5);
      this.controls.target.set(0, 0.1, 0);
    } else {
      this.camera.position.set(0, 0.4, 3.3);
      this.controls.target.set(0, 0, 0);
    }
    this.controls.update();
  }

  selectPart(idx) {
    if (idx < 0 || idx >= this.parts.length) return;
    this.selectedIdx = idx;
    this.parts[idx].flash = 0.85;
    this._emitAssemblyState();
  }

  snapPart(idx) {
    const p = this.parts[idx];
    if (!p) return;
    const wasAssembled = p.target <= 0.05;
    p.target = wasAssembled ? 1.0 : 0.0;
    p.flash = 1.0;

    if (!wasAssembled) {
      playSnapSound(p.meta.rosca);
      const nextUnmounted = this.parts.findIndex((item) => item.target > 0.05);
      this.selectedIdx = nextUnmounted;
      if (nextUnmounted < 0) {
        setTimeout(() => this.active && playVictoryChord(), 260);
      }
    } else {
      this.selectedIdx = idx;
    }
    this._emitAssemblyState();
  }

  snapSelected() {
    if (this.selectedIdx >= 0 && this.parts[this.selectedIdx]) {
      this.snapPart(this.selectedIdx);
      return;
    }
    const nextIdx = this.parts.findIndex((p) => p.target > 0.05);
    if (nextIdx >= 0) {
      this.snapPart(nextIdx);
    } else {
      this.explodeAll();
    }
  }

  assembleAll() {
    this.parts.forEach((p, i) => {
      setTimeout(() => {
        if (!this.active) return;
        p.target = 0.0;
        p.flash = 0.8;
        if (i === this.parts.length - 1) {
          this.selectedIdx = -1;
          playVictoryChord();
        } else if (i % 2 === 0) {
          playSnapSound(p.meta.rosca);
        }
        this._emitAssemblyState();
      }, i * 150);
    });
  }

  explodeAll() {
    for (const p of this.parts) p.target = 1.0;
    this.selectedIdx = this.parts.length > 0 ? 0 : -1;
    this._emitAssemblyState();
  }

  _emitAssemblyState() {
    if (!this.onAssemblyChange) return;
    const total = this.parts.length;
    const done = this.parts.filter((p) => p.target <= 0.05).length;
    this.onAssemblyChange({ total, done, selectedIdx: this.selectedIdx, parts: this.parts });
  }

  _applyPartTransforms() {
    const pulse = 0.5 + 0.5 * Math.sin(this._pulseTime * 5.0);
    this.parts.forEach((p, idx) => {
      const t = p.progress;
      p.mesh.position.set(
        p.basePos.x + p.offset.x * t,
        p.basePos.y + p.offset.y * t,
        p.basePos.z + p.offset.z * t
      );
      if (p.meta.rosca) {
        p.mesh.rotation.y = t * Math.PI * 2.0;
      }
      const isSel = idx === this.selectedIdx && p.target > 0.05;
      const glow = Math.max(p.flash, isSel ? 0.35 + 0.45 * pulse : 0);
      if (p.flash > 0.01) p.flash *= 0.88;
      p.mesh.traverse((ch) => {
        if (ch.isMesh && ch.material && ch.material.emissive) {
          ch.material.emissive.setRGB(0.32 * glow, 0.14 * glow, 0.04 * glow);
        }
      });
    });
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (!this.active) return;

    this._pulseTime += 0.016;
    if (this.autoSpin) {
      this.rootGroup.rotation.y += 0.005;
    }

    if (this.isMultipart && this.parts.length) {
      for (const p of this.parts) {
        const diff = p.target - p.progress;
        if (Math.abs(diff) > 0.0008) {
          p.progress += diff * 0.15;
        }
      }
      this._applyPartTransforms();
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
