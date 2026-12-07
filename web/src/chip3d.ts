/**
 * The 3D chip on the arena page: a glossy package with gold pins and one square per answer bit on top.
 * Squares for public bits light up (lavender for a 1, mint for a 0). three.js is loaded only when this runs.
 */
export async function mountChip(canvas: HTMLCanvasElement, answerBits: number, bits: number[]): Promise<void> {
  const THREE = await import('three');
  const { RoundedBoxGeometry } = await import('three/examples/jsm/geometries/RoundedBoxGeometry.js');
  const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');

  let renderer: InstanceType<typeof THREE.WebGLRenderer>;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    canvas.remove(); // No WebGL: the floating numbers still tell the story.
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  cam.position.set(0, 7.4, 9.6);
  cam.lookAt(0, 0, 0);

  const chip = new THREE.Group();
  scene.add(chip);
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0x23213a, roughness: 0.28, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.15 });
  chip.add(new THREE.Mesh(new RoundedBoxGeometry(4, 0.5, 4, 6, 0.18), bodyMat));
  const gold = new THREE.MeshStandardMaterial({ color: 0xe6c27a, metalness: 1, roughness: 0.25 });
  const pin = new THREE.BoxGeometry(0.11, 0.07, 0.42);
  const per = 16;
  for (let s = 0; s < 4; s++)
    for (let k = 0; k < per; k++) {
      const m = new THREE.Mesh(pin, gold);
      m.position.set(-1.65 + (k * 3.3) / (per - 1), -0.12, 2.15);
      const g = new THREE.Group();
      g.add(m);
      g.rotation.y = (s * Math.PI) / 2;
      chip.add(g);
    }

  // Grid of answer bits: square-ish, sized to fit the top face.
  const cols = Math.ceil(Math.sqrt(answerBits));
  const rows = Math.ceil(answerBits / cols);
  const step = Math.min(0.38, 3.0 / cols);
  const cell = new RoundedBoxGeometry(step * 0.84, 0.04, step * 0.84, 2, step * 0.13);
  const off = new THREE.MeshStandardMaterial({ color: 0x3a3755, roughness: 0.6 });
  const one = new THREE.MeshStandardMaterial({ color: 0xb8a6ff, emissive: 0x7a5cff, emissiveIntensity: 0.9, roughness: 0.3 });
  const zero = new THREE.MeshStandardMaterial({ color: 0x9fe6d0, emissive: 0x3fbf98, emissiveIntensity: 0.9, roughness: 0.3 });
  const cells: InstanceType<typeof THREE.Mesh>[] = [];
  for (let i = 0; i < answerBits; i++) {
    const m = new THREE.Mesh(cell, off);
    m.position.set((-(cols - 1) / 2 + (i % cols)) * step, 0.27, (-(rows - 1) / 2 + Math.floor(i / cols)) * step);
    chip.add(m);
    cells.push(m);
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  bits.forEach((b, i) => setTimeout(() => cells[i] && (cells[i]!.material = b ? one : zero), still ? 0 : 700 + i * 70));

  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d0ff, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(3, 6, 4);
  scene.add(key);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(3.4, 48), new THREE.MeshBasicMaterial({ color: 0x5b4bb0, transparent: true, opacity: 0.12 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.9;
  shadow.scale.set(1, 0.8, 1);
  scene.add(shadow);
  // Dark mode: lift the body a little and add a soft lavender rim light so the chip stands out.
  const rim = new THREE.DirectionalLight(0xb3a3ff, 0);
  rim.position.set(-4, 2, -5);
  scene.add(rim);
  const theme = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    bodyMat.color.setHex(dark ? 0x2b2748 : 0x23213a);
    rim.intensity = dark ? 0.9 : 0;
    (shadow.material as InstanceType<typeof THREE.MeshBasicMaterial>).opacity = dark ? 0.35 : 0.12;
    (shadow.material as InstanceType<typeof THREE.MeshBasicMaterial>).color.setHex(dark ? 0x000000 : 0x5b4bb0);
  };
  theme();
  addEventListener('themechange', theme);

  let mx = 0;
  let my = 0;
  const onMove = (e: PointerEvent) => {
    mx = e.clientX / innerWidth - 0.5;
    my = e.clientY / innerHeight - 0.5;
  };
  addEventListener('pointermove', onMove);
  const size = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  };
  size();
  const ro = new ResizeObserver(size);
  ro.observe(canvas);

  const t0 = performance.now();
  const loop = () => {
    // Stop and free the GPU when the page changes.
    if (!canvas.isConnected) {
      removeEventListener('pointermove', onMove);
      removeEventListener('themechange', theme);
      ro.disconnect();
      renderer.dispose();
      return;
    }
    const t = (performance.now() - t0) / 1000;
    const target = (still ? 0.5 : 0.5 + Math.sin(t * 0.25) * 0.35) + mx * 0.6;
    chip.rotation.y += (target - chip.rotation.y) * 0.04;
    chip.rotation.x += (my * 0.25 - chip.rotation.x) * 0.04;
    chip.position.y = still ? 0 : Math.sin(t * 0.9) * 0.08;
    renderer.render(scene, cam);
    requestAnimationFrame(loop);
  };
  loop();
}
