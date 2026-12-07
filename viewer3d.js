import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const gltfLoader = new GLTFLoader();
const modelCache = new Map(); // url -> Promise<THREE.Group>

function loadNormalizedModel(url) {
  if (modelCache.has(url)) return modelCache.get(url);

  const promise = new Promise((resolve, reject) => {
    gltfLoader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);

        root.position.sub(center);
        const scale = 1.65 / maxDim;
        root.scale.setScalar(scale);

        const wrapper = new THREE.Group();
        wrapper.add(root);
        resolve(wrapper);
      },
      undefined,
      (err) => reject(err)
    );
  });

  modelCache.set(url, promise);
  return promise;
}

function createStudioScene(colorHex = "#c6ccd8") {
  const scene = new THREE.Scene();

  const hemi = new THREE.HemisphereLight(0xf2f6ff, 0x262b38, 1.35);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
  keyLight.position.set(2.4, 3.6, 3.0);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xff9b6a, 0.9);
  rimLight.position.set(-2.5, 2.0, -2.5);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0x88b4ff, 0.55);
  fillLight.position.set(-2.0, -1.0, 2.0);
  scene.add(fillLight);

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.42,
    metalness: 0.08,
  });

  return { scene, material };
}

function applyMaterialToGroup(group, material) {
  group.traverse((child) => {
    if (child.isMesh) {
      child.material = material;
    }
  });
}

/**
 * Single shared WebGLRenderer using setScissor so every visible product card
 * spins smoothly in real 3D without exceeding mobile WebGL context limits.
 */
export class CatalogSceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.items = new Map(); // element -> entry
    this.visible = new Set();
    this.paused = false;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const item = this.items.get(entry.target);
          if (!item) continue;
          if (entry.isIntersecting) {
            this.visible.add(item);
            this._ensureLoaded(item);
          } else {
            this.visible.delete(item);
          }
        }
      },
      { rootMargin: "120px 0px" }
    );

    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);
    this.resize();
    this._tick();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
  }

  setPaused(paused) {
    this.paused = paused;
    this.canvas.style.visibility = paused ? "hidden" : "visible";
  }

  clear() {
    for (const el of this.items.keys()) {
      this.observer.unobserve(el);
    }
    this.items.clear();
    this.visible.clear();
    this.renderer.setScissorTest(false);
    this.renderer.clear();
  }

  registerCard(element, modelUrl, accentHex = "#d3d8e2") {
    const { scene, material } = createStudioScene(accentHex);
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
    camera.position.set(0, 0.35, 3.35);
    camera.lookAt(0, 0, 0);

    const pivot = new THREE.Group();
    scene.add(pivot);

    const entry = {
      element,
      modelUrl,
      scene,
      camera,
      pivot,
      material,
      loaded: false,
      loading: false,
      phase: Math.random() * Math.PI * 2,
    };

    this.items.set(element, entry);
    this.observer.observe(element);
  }

  _ensureLoaded(entry) {
    if (entry.loaded || entry.loading) return;
    entry.loading = true;
    loadNormalizedModel(entry.modelUrl)
      .then((template) => {
        const clone = template.clone(true);
        applyMaterialToGroup(clone, entry.material);
        entry.pivot.add(clone);
        entry.loaded = true;
      })
      .catch(() => {
        entry.loading = false;
      });
  }

  _tick() {
    requestAnimationFrame(() => this._tick());
    if (this.paused) return;

    const renderer = this.renderer;
    const w = window.innerWidth;
    const h = window.innerHeight;

    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.setScissorTest(true);

    const now = performance.now() * 0.0007;

    for (const entry of this.visible) {
      if (!entry.loaded) continue;
      const rect = entry.element.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > h || rect.right < 0 || rect.left > w || rect.width < 10) {
        continue;
      }

      const left = Math.floor(rect.left);
      const bottom = Math.floor(h - rect.bottom);
      const width = Math.floor(rect.width);
      const height = Math.floor(rect.height);

      renderer.setViewport(left, bottom, width, height);
      renderer.setScissor(left, bottom, width, height);

      entry.camera.aspect = width / Math.max(height, 1);
      entry.camera.updateProjectionMatrix();

      entry.pivot.rotation.y = now + entry.phase;
      renderer.render(entry.scene, entry.camera);
    }
  }
}

/**
 * Interactive full-control modal 3D viewer with OrbitControls (rotate + pinch/wheel zoom)
 * and live filament color switching.
 */
export class ModalViewer {
  constructor(canvas, loaderEl) {
    this.canvas = canvas;
    this.loaderEl = loaderEl;
    this.active = false;
    this.autoSpin = true;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    const { scene, material } = createStudioScene("#23262e");
    this.scene = scene;
    this.material = material;

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 30);
    this.camera.position.set(0, 0.45, 3.2);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.4;
    this.controls.maxDistance = 6.5;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 2.2;

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);

    // Subtle turntable disc under the piece
    const discGeo = new THREE.CylinderGeometry(1.05, 1.12, 0.06, 48);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x1b202d,
      roughness: 0.7,
      metalness: 0.2,
    });
    this.turntable = new THREE.Mesh(discGeo, discMat);
    this.turntable.position.y = -0.88;
    this.scene.add(this.turntable);

    window.addEventListener("resize", () => this.resize());
    this._loop();
  }

  resize() {
    if (!this.active) return;
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth || 360;
    const h = parent.clientHeight || 360;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  async open(modelUrl, colorHex) {
    this.active = true;
    this.loaderEl.hidden = false;
    this.setColor(colorHex);
    this.resetCamera();

    while (this.pivot.children.length > 0) {
      this.pivot.remove(this.pivot.children[0]);
    }

    requestAnimationFrame(() => this.resize());

    try {
      const template = await loadNormalizedModel(modelUrl);
      const clone = template.clone(true);
      applyMaterialToGroup(clone, this.material);

      // Rest bottom on turntable
      const box = new THREE.Box3().setFromObject(clone);
      clone.position.y += -0.85 - box.min.y;

      this.pivot.add(clone);
    } finally {
      this.loaderEl.hidden = true;
      this.resize();
    }
  }

  close() {
    this.active = false;
  }

  setColor(hex) {
    this.material.color.set(hex || "#c6ccd8");
  }

  toggleSpin() {
    this.autoSpin = !this.autoSpin;
    this.controls.autoRotate = this.autoSpin;
    return this.autoSpin;
  }

  resetCamera() {
    this.camera.position.set(0, 0.45, 3.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (!this.active) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
