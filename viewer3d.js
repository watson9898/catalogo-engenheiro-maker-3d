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
    osc.frequency.setValueAtTime(isScrew ? 260 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(isScrew ? 620 : 180, now + (isScrew ? 0.14 : 0.065));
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
    this.parts = []; // { mesh, meta, progress (0=assembled, 1=exploded), target, screwSpin }
    this.onAssemblyChange = null;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 50);
    this.camera.position.set(0, 0.45, 3.6);

    // Studio 3-point + hemisphere lighting
    this.scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x1b2030, 1.35));
    const key = new THREE.DirectionalLight(0xffffff, 1.85);
    key.position.set(2.8, 4.2, 3.4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff9b6a, 0.85);
    rim.position.set(-2.8, 2.2, -2.6);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0x88b4ff, 0.65);
    fill.position.set(-2.2, -0.5, 2.2);
    this.scene.add(fill);

    // Subtle studio pedestal disc
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.45, 48),
      new THREE.MeshStandardMaterial({ color: 0x131826, roughness: 0.85, metalness: 0.1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.95;
    this.scene.add(floor);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 7.2;

    this.singleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#23262e"),
      roughness: 0.42,
      metalness: 0.08,
    });

    // Raycaster for direct 3D tap-to-assemble!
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
      if (dist > 8) return; // drag orbit, not tap
      const rect = canvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const meshes = this.parts.map((p) => p.mesh);
      const hits = this.raycaster.intersectObjects(meshes, true);
      if (hits.length > 0) {
        let obj = hits[0].object;
        const idx = this.parts.findIndex((p) => p.mesh === obj || p.mesh.getObjectById(obj.id));
        if (idx >= 0) {
          this.togglePart(idx);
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
    this.loaderEl.hidden = false;
    this.loaderEl.textContent = "Carregando modelo 3D...";
    this.resize();

    while (this.rootGroup.children.length) {
      this.rootGroup.remove(this.rootGroup.children[0]);
    }

    try {
      const raw = await loadGltfRaw(produto.modelo_3d);
      const clone = raw.clone(true);

      if (this.isMultipart) {
        // Multi-part model is already centered & normalized in export_multipart_glbs.py
        this.rootGroup.add(clone);
        for (const meta of produto.pecas) {
          const obj = clone.getObjectByName(meta.node);
          if (!obj) continue;
          // Clone material per part so highlight emissive works independently
          obj.traverse((ch) => {
            if (ch.isMesh && ch.material) {
              ch.material = ch.material.clone();
            }
          });
          this.parts.push({
            mesh: obj,
            meta,
            basePos: obj.position.clone(),
            offset: new THREE.Vector3(meta.offset[0], meta.offset[1], meta.offset[2]),
            progress: 1.0, // starts exploded so the customer immediately sees every colored part!
            target: 1.0,
            flash: 0,
          });
        }
        this._applyPartTransforms();
        this.camera.position.set(1.4, 0.9, 4.3);
        this.controls.target.set(0, 0.15, 0);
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
        this.camera.position.set(0, 0.45, 3.4);
        this.controls.target.set(0, 0, 0);
      }

      this.controls.update();
      this.loaderEl.hidden = true;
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
    if (!this.isMultipart) {
      this.singleMat.color.set(hex);
    }
  }

  resetCamera() {
    this.rootGroup.rotation.set(0, 0, 0);
    if (this.isMultipart) {
      this.camera.position.set(1.4, 0.9, 4.3);
      this.controls.target.set(0, 0.15, 0);
    } else {
      this.camera.position.set(0, 0.45, 3.4);
      this.controls.target.set(0, 0, 0);
    }
    this.controls.update();
  }

  setExplodeFactor(t) {
    for (const p of this.parts) {
      p.target = t;
    }
    this._emitAssemblyState();
  }

  assembleNext() {
    const idx = this.parts.findIndex((p) => p.target > 0.05);
    if (idx < 0) {
      this.explodeAll();
      return -1;
    }
    this.parts[idx].target = 0.0;
    this.parts[idx].flash = 1.0;
    playSnapSound(this.parts[idx].meta.rosca);
    this._emitAssemblyState();
    return idx;
  }

  togglePart(idx) {
    const p = this.parts[idx];
    if (!p) return;
    p.target = p.target > 0.5 ? 0.0 : 1.0;
    p.flash = 1.0;
    if (p.target === 0.0) playSnapSound(p.meta.rosca);
    this._emitAssemblyState();
  }

  assembleAll() {
    this.parts.forEach((p, i) => {
      setTimeout(() => {
        if (!this.active) return;
        p.target = 0.0;
        p.flash = 0.8;
        if (i === this.parts.length - 1 || i % 2 === 0) playSnapSound(p.meta.rosca);
        this._emitAssemblyState();
      }, i * 160);
    });
  }

  explodeAll() {
    for (const p of this.parts) {
      p.target = 1.0;
    }
    this._emitAssemblyState();
  }

  _emitAssemblyState() {
    if (!this.onAssemblyChange) return;
    const total = this.parts.length;
    const done = this.parts.filter((p) => p.target <= 0.05).length;
    const nextIdx = this.parts.findIndex((p) => p.target > 0.05);
    const avgExplode = total ? this.parts.reduce((s, p) => s + p.target, 0) / total : 0;
    this.onAssemblyChange({ total, done, nextIdx, avgExplode, parts: this.parts });
  }

  _applyPartTransforms() {
    for (const p of this.parts) {
      const t = p.progress;
      p.mesh.position.set(
        p.basePos.x + p.offset.x * t,
        p.basePos.y + p.offset.y * t,
        p.basePos.z + p.offset.z * t
      );
      // Rosca M18 gira 360° enquanto sobe/desce!
      if (p.meta.rosca) {
        p.mesh.rotation.y = t * Math.PI * 2.0;
      }
      if (p.flash > 0.01) {
        p.flash *= 0.9;
        p.mesh.traverse((ch) => {
          if (ch.isMesh && ch.material && ch.material.emissive) {
            ch.material.emissive.setRGB(0.28 * p.flash, 0.12 * p.flash, 0.04 * p.flash);
          }
        });
      }
    }
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (!this.active) return;

    if (this.autoSpin) {
      this.rootGroup.rotation.y += 0.0055;
    }

    if (this.isMultipart && this.parts.length) {
      let dirty = false;
      for (const p of this.parts) {
        const diff = p.target - p.progress;
        if (Math.abs(diff) > 0.001 || p.flash > 0.01) {
          p.progress += diff * 0.14;
          dirty = true;
        }
      }
      if (dirty) this._applyPartTransforms();
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
