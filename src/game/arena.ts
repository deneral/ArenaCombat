/**
 * Arena: flat neutral ground, clearly bounded circular wall, consistent lighting.
 * No props, no clutter — readability first.
 */
import * as THREE from 'three';
import { CONFIG } from './config';

export function buildArena(scene: THREE.Scene): {
  ground: THREE.Mesh;
  wall: THREE.Mesh;
  dispose: () => void;
} {
  const A = CONFIG.arena;
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  // --- Ground: flat neutral disc ---
  const groundGeo = new THREE.CircleGeometry(A.radius, 96);
  const groundMat = new THREE.MeshStandardMaterial({
    color: A.groundColor,
    roughness: 0.93,
    metalness: 0.05,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  disposables.push(groundGeo, groundMat);

  // --- Boundary wall ---
  const wallGeo = new THREE.CylinderGeometry(A.radius, A.radius, A.wallHeight, 96, 1, true);
  const wallMat = new THREE.MeshStandardMaterial({
    color: A.wallColor,
    roughness: 0.8,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.position.y = A.wallHeight / 2;
  scene.add(wall);
  disposables.push(wallGeo, wallMat);

  // --- Readability aids: concentric rings + center marker (flat, subtle) ---
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x6a6a70, transparent: true, opacity: 0.55 });
  disposables.push(ringMat);
  const radii = [2.5, 5, 7.5, 10, 12.5];
  const ringGroup = new THREE.Group();
  for (const r of radii) {
    const g = new THREE.RingGeometry(r - 0.03, r + 0.03, 96);
    const m = new THREE.Mesh(g, ringMat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.011;
    ringGroup.add(m);
    disposables.push(g);
  }
  const cG = new THREE.RingGeometry(0.28, 0.34, 48);
  const cM = new THREE.Mesh(cG, ringMat);
  cM.rotation.x = -Math.PI / 2;
  cM.position.y = 0.011;
  ringGroup.add(cM);
  disposables.push(cG);
  scene.add(ringGroup);

  // --- Danger boundary highlight at the wall base ---
  const edgeG = new THREE.RingGeometry(A.radius - 0.1, A.radius, 96);
  const edgeM = new THREE.MeshBasicMaterial({ color: 0xd8d8dc, transparent: true, opacity: 0.5 });
  const edge = new THREE.Mesh(edgeG, edgeM);
  edge.rotation.x = -Math.PI / 2;
  edge.position.y = 0.013;
  scene.add(edge);
  disposables.push(edgeG, edgeM);

  // --- Lighting: one warm key light + cool fill, stable and soft ---
  const hemi = new THREE.HemisphereLight(0xdfe4ee, 0x3c3c40, 0.9);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff2e0, 2.2);
  key.position.set(9, 14, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -18;
  key.shadow.camera.right = 18;
  key.shadow.camera.top = 18;
  key.shadow.camera.bottom = -18;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 40;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x9db4d6, 0.55);
  rim.position.set(-10, 8, -9);
  scene.add(rim);

  scene.fog = new THREE.FogExp2(0x11131a, A.fogDensity);
  scene.background = new THREE.Color(0x11131a);

  return {
    ground,
    wall,
    dispose: () => {
      for (const d of disposables) d.dispose();
      scene.remove(ground, wall, ringGroup, edge, hemi, key, rim);
    },
  };
}
