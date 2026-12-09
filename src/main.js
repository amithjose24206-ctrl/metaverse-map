import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import nipplejs from 'nipplejs';
import { io } from 'socket.io-client';
import regions from './regions.json';

// Preserve base simulated player counts so live multiplayer counts can merge cleanly
for (const r of regions) {
  r.basePlayers = r.players;
}
const regionById = new Map(regions.map((r) => [r.id, r]));

// ============================================================================
// Scene & Renderer
// ============================================================================
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb);
scene.fog = new THREE.Fog(0x87ceeb, 80, 250);

const camera = new THREE.PerspectiveCamera(
  70,
  window.innerWidth / window.innerHeight,
  0.1,
  500
);
camera.rotation.order = 'YXZ';
camera.position.set(0, 1.7, 8);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const appEl = document.getElementById('app');
appEl.appendChild(renderer.domElement);

// Keep camera aspect ratio and renderer size synced with the viewport
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  applyMapTransform();
});

// ============================================================================
// Lighting
// ============================================================================
const hemiLight = new THREE.HemisphereLight(0xffffff, 0x445566, 1.2);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
dirLight.position.set(50, 100, 30);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
dirLight.shadow.camera.left = -110;
dirLight.shadow.camera.right = 110;
dirLight.shadow.camera.top = 110;
dirLight.shadow.camera.bottom = -110;
dirLight.shadow.camera.near = 10;
dirLight.shadow.camera.far = 260;
scene.add(dirLight);

// ============================================================================
// 3D Floating Region Label Sprites
// ============================================================================
const regionSprites = new Map();

function drawRegionBadgeCanvas(canvas, region) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const r = 20;
  const borderColor = region.locked ? '#9e9e9e' : region.color;
  const subtitle = `${region.category} · ${region.locked ? 'Locked' : `${region.players} online`}`;

  ctx.clearRect(0, 0, w, h);

  // Rounded dark translucent badge background
  ctx.beginPath();
  ctx.roundRect(6, 6, w - 12, h - 12, r);
  ctx.fillStyle = 'rgba(12, 18, 28, 0.86)';
  ctx.fill();

  // Colored region accent border
  ctx.lineWidth = 6;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Region name
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
  ctx.fillText(region.name, w / 2, h * 0.38);

  // Category & online count subtitle
  ctx.fillStyle = region.locked ? '#b0bec5' : '#90caf9';
  ctx.font = '600 26px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, w / 2, h * 0.72);
}

function createRegionSprite(region) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 136;
  drawRegionBadgeCanvas(canvas, region);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(9, 2.4, 1);
  sprite.position.set(region.position[0], 15.8, region.position[2]);
  sprite.userData.canvas = canvas;
  sprite.userData.region = region;
  return sprite;
}

// Refresh a region's 3D floating badge when live player counts update
function updateRegionSprite(region) {
  const sprite = regionSprites.get(region.id);
  if (!sprite) return;
  drawRegionBadgeCanvas(sprite.userData.canvas, region);
  sprite.material.map.needsUpdate = true;
}

// ============================================================================
// World, Regions & Procedural Landmarks
// ============================================================================
const WORLD = 200;
const HALF_WORLD = WORLD / 2;
const BOUND_LIMIT = HALF_WORLD - 2; // Clamp player within [-98, 98]
const EYE_HEIGHT = 1.7;

// Green ground plane spanning 200x200 units
const groundGeo = new THREE.PlaneGeometry(WORLD, WORLD);
const groundMat = new THREE.MeshStandardMaterial({ color: 0x4a7c59 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Spawn a colored platform, glowing beacon, 3D label sprite, and landmarks per region
const beacons = [];

for (const r of regions) {
  const [x, , z] = r.position;
  const regionColor = new THREE.Color(r.color);

  // Region platform cylinder
  const platformGeo = new THREE.CylinderGeometry(10, 10, 0.4, 32);
  const platformMat = new THREE.MeshStandardMaterial({ color: regionColor });
  const platform = new THREE.Mesh(platformGeo, platformMat);
  platform.position.set(x, 0.2, z);
  platform.receiveShadow = true;
  platform.castShadow = true;
  scene.add(platform);

  // Semi-transparent glowing beacon cylinder
  const beaconGeo = new THREE.CylinderGeometry(0.4, 0.4, 14, 12);
  const beaconMat = new THREE.MeshBasicMaterial({
    color: regionColor,
    transparent: true,
    opacity: 0.6,
  });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(x, 7, z);
  beacon.userData.region = r;
  scene.add(beacon);

  beacons.push(beacon);

  // Floating 3D region label sprite above beacon
  const sprite = createRegionSprite(r);
  scene.add(sprite);
  regionSprites.set(r.id, sprite);

  // Region-specific architectural landmarks (keeping platform center clear for landing)
  if (r.id === 'plaza') {
    const pillarGeo = new THREE.CylinderGeometry(0.6, 0.6, 5, 16);
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xe0f7fa, roughness: 0.35 });
    const capGeo = new THREE.CylinderGeometry(0.85, 0.85, 0.35, 16);
    const capMat = new THREE.MeshStandardMaterial({ color: 0x26c6da, roughness: 0.3 });

    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2;
      const px = x + Math.cos(angle) * 8;
      const pz = z + Math.sin(angle) * 8;

      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.set(px, 2.9, pz);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      scene.add(pillar);

      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(px, 5.55, pz);
      cap.castShadow = true;
      scene.add(cap);
    }

    const fountainGeo = new THREE.TorusGeometry(2.5, 0.35, 12, 32);
    const fountainMat = new THREE.MeshStandardMaterial({ color: 0xf5f9fc, roughness: 0.25 });
    const fountain = new THREE.Mesh(fountainGeo, fountainMat);
    fountain.rotation.x = Math.PI / 2;
    fountain.position.set(x, 0.55, z);
    fountain.castShadow = true;
    fountain.receiveShadow = true;
    scene.add(fountain);
  } else if (r.id === 'arena') {
    const wallGeo = new THREE.BoxGeometry(4, 3.5, 1.2);
    const redMat = new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.5 });
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.6 });

    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const wx = x + Math.cos(angle) * 9.5;
      const wz = z + Math.sin(angle) * 9.5;

      const wall = new THREE.Mesh(wallGeo, i % 2 === 0 ? redMat : slateMat);
      wall.position.set(wx, 2.15, wz);
      wall.lookAt(x, 2.15, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      scene.add(wall);
    }
  } else if (r.id === 'market') {
    const stallGeo = new THREE.BoxGeometry(3, 2.6, 2.5);
    const roofGeo = new THREE.ConeGeometry(2.3, 1.3, 4);
    const bodyColors = [0xff7043, 0xffca28, 0x26a69a, 0xab47bc, 0x42a5f5, 0xec407a];
    const roofColors = [0xd84315, 0xf57f17, 0x00695c, 0x6a1b9a, 0x1565c0, 0xad1457];
    const zOffsets = [-5.2, 0, 5.2];

    for (let i = 0; i < 6; i++) {
      const side = i < 3 ? -1 : 1;
      const sx = x + side * 6.5;
      const sz = z + zOffsets[i % 3];

      const stall = new THREE.Mesh(
        stallGeo,
        new THREE.MeshStandardMaterial({ color: bodyColors[i], roughness: 0.55 })
      );
      stall.position.set(sx, 1.7, sz);
      stall.castShadow = true;
      stall.receiveShadow = true;
      scene.add(stall);

      const roof = new THREE.Mesh(
        roofGeo,
        new THREE.MeshStandardMaterial({ color: roofColors[i], roughness: 0.45 })
      );
      roof.position.set(sx, 3.65, sz);
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      scene.add(roof);
    }
  } else if (r.id === 'vault') {
    const domeGeo = new THREE.SphereGeometry(5, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    const domeMat = new THREE.MeshStandardMaterial({
      color: 0x37474f,
      metalness: 0.75,
      roughness: 0.35,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.set(x, 0.4, z);
    dome.castShadow = true;
    dome.receiveShadow = true;
    scene.add(dome);

    const bollardGeo = new THREE.CylinderGeometry(0.35, 0.45, 2.0, 12);
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 0x212121,
      metalness: 0.6,
      roughness: 0.4,
    });
    const lightGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 12);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xff5252 });

    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2;
      const bx = x + Math.cos(angle) * 8.2;
      const bz = z + Math.sin(angle) * 8.2;

      const bollard = new THREE.Mesh(bollardGeo, bollardMat);
      bollard.position.set(bx, 1.4, bz);
      bollard.castShadow = true;
      bollard.receiveShadow = true;
      scene.add(bollard);

      const beaconCap = new THREE.Mesh(lightGeo, lightMat);
      beaconCap.position.set(bx, 2.45, bz);
      scene.add(beaconCap);
    }
  }
}

// ============================================================================
// DOM References
// ============================================================================
const netStatusEl = document.getElementById('net-status');
const activeRegionBadgeEl = document.getElementById('active-region-badge');
const toggleViewBtn = document.getElementById('toggle-view-btn');
const toggleTravelBtn = document.getElementById('toggle-travel-btn');
const toggleTouchBtn = document.getElementById('toggle-touch-btn');

const minimapBoxEl = document.getElementById('minimap-box');
const minimapCanvasEl = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvasEl.getContext('2d');
const minimapMarkersEl = document.getElementById('minimap-markers');
const minimapPlayerEl = document.getElementById('minimap-player');

const touchControlsEl = document.getElementById('touch-controls');
const joystickZoneEl = document.getElementById('joystick-zone');
const touchLookZoneEl = document.getElementById('touch-look-zone');

const mapPanelEl = document.getElementById('map-panel');
const mapSearchEl = document.getElementById('map-search');
const filterBtns = Array.from(document.querySelectorAll('.filter-btn'));
const resetZoomBtn = document.getElementById('map-reset-zoom');
const mapViewportEl = document.getElementById('map-viewport');
const mapWrapEl = document.getElementById('map-wrap');
const mapImageEl = document.getElementById('map-image');
const markersEl = document.getElementById('markers');
const playerIconEl = document.getElementById('player-icon');

const tooltipEl = document.getElementById('marker-tooltip');
const ttThumbEl = document.getElementById('tt-thumb');
const ttNameEl = document.getElementById('tt-name');
const ttMetaEl = document.getElementById('tt-meta');

const detailsEl = document.getElementById('details');
const titleEl = document.getElementById('d-title');
const infoEl = document.getElementById('d-info');
const descEl = document.getElementById('d-desc');
const teleportBtn = document.getElementById('d-teleport');
const flyBtn = document.getElementById('d-fly');
const closeBtn = document.getElementById('d-close');
const fadeEl = document.getElementById('fade');

// ============================================================================
// Separate Region Sub-Scenes with Explicit GPU Disposal
// ============================================================================
const gltfLoader = new GLTFLoader();
let activeSubSceneRegion = null;
const subSceneGroup = new THREE.Group();
scene.add(subSceneGroup);
const subSceneAnimatables = [];

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'lightMap',
  'envMap',
];

function disposeMaterial(mat) {
  if (!mat) return;
  for (const key of TEXTURE_KEYS) {
    if (mat[key] && typeof mat[key].dispose === 'function') {
      mat[key].dispose();
    }
  }
  if (typeof mat.dispose === 'function') {
    mat.dispose();
  }
}

function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) disposeMaterial(m);
      } else {
        disposeMaterial(obj.material);
      }
    }
  });
  group.clear();
}

function buildProceduralSubScene(regionId, cx, cz) {
  if (regionId === 'plaza') {
    // Central glowing hologram crystal/globe rotating above the fountain
    const globe = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.15, 1),
      new THREE.MeshStandardMaterial({
        color: 0x4fc3f7,
        emissive: 0x0288d1,
        emissiveIntensity: 0.75,
        wireframe: true,
      })
    );
    globe.position.set(cx, 3.6, cz);
    subSceneGroup.add(globe);
    subSceneAnimatables.push({ obj: globe, type: 'spinBob', baseY: 3.6, speed: 1.1 });

    // Floating light rings orbiting the plaza fountain
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(2.1 + i * 0.75, 0.06, 10, 48),
        new THREE.MeshBasicMaterial({
          color: i === 0 ? 0x80deea : 0x4fc3f7,
          transparent: true,
          opacity: 0.75,
        })
      );
      ring.position.set(cx, 3.6, cz);
      ring.rotation.x = Math.PI / 2 + (i === 0 ? 0.35 : -0.35);
      subSceneGroup.add(ring);
      subSceneAnimatables.push({ obj: ring, type: 'orbitRing', speed: i === 0 ? 0.9 : -0.7 });
    }
  } else if (regionId === 'arena') {
    // Floating energy scoreboard ring high above the arena floor
    const scoreRing = new THREE.Mesh(
      new THREE.TorusGeometry(4.8, 0.22, 12, 40),
      new THREE.MeshStandardMaterial({
        color: 0xff5252,
        emissive: 0xd50000,
        emissiveIntensity: 0.85,
        roughness: 0.25,
      })
    );
    scoreRing.rotation.x = Math.PI / 2;
    scoreRing.position.set(cx, 7.2, cz);
    subSceneGroup.add(scoreRing);
    subSceneAnimatables.push({ obj: scoreRing, type: 'spinFlat', speed: 0.65 });

    // 4 animated corner plasma/flame pylons
    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2;
      const px = cx + Math.cos(angle) * 6.8;
      const pz = cz + Math.sin(angle) * 6.8;

      const pylon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.45, 2.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x37474f, metalness: 0.6, roughness: 0.4 })
      );
      pylon.position.set(px, 1.5, pz);
      subSceneGroup.add(pylon);

      const flame = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.55, 0),
        new THREE.MeshBasicMaterial({ color: 0xff6e40, transparent: true, opacity: 0.9 })
      );
      flame.position.set(px, 3.1, pz);
      subSceneGroup.add(flame);
      subSceneAnimatables.push({ obj: flame, type: 'pulseFlame', baseY: 3.1, phase: i * 1.4 });
    }
  } else if (regionId === 'market') {
    // Glowing lantern string arches across the market aisle
    for (let row = -1; row <= 1; row++) {
      const rz = cz + row * 4.5;
      for (let j = -2; j <= 2; j++) {
        const lx = cx + j * 1.8;
        const archY = 4.6 + Math.cos((j / 2) * (Math.PI / 2)) * 1.1;
        const lantern = new THREE.Mesh(
          new THREE.SphereGeometry(0.26, 12, 10),
          new THREE.MeshBasicMaterial({ color: j % 2 === 0 ? 0xffd54f : 0xff8a65 })
        );
        lantern.position.set(lx, archY, rz);
        subSceneGroup.add(lantern);
        subSceneAnimatables.push({ obj: lantern, type: 'pulseFlame', baseY: archY, phase: j + row });
      }
    }

    // 2 rotating display pedestals with floating holographic artifacts
    for (const offsetZ of [-3.2, 3.2]) {
      const ped = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7, 0.9, 1.1, 16),
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.5 })
      );
      ped.position.set(cx, 0.95, cz + offsetZ);
      subSceneGroup.add(ped);

      const artifact = new THREE.Mesh(
        new THREE.TorusKnotGeometry(0.42, 0.14, 48, 8),
        new THREE.MeshStandardMaterial({
          color: 0xffca28,
          emissive: 0xff8f00,
          emissiveIntensity: 0.7,
          roughness: 0.2,
          metalness: 0.5,
        })
      );
      artifact.position.set(cx, 2.35, cz + offsetZ);
      subSceneGroup.add(artifact);
      subSceneAnimatables.push({ obj: artifact, type: 'spinBob', baseY: 2.35, speed: 1.4 });
    }
  } else if (regionId === 'vault') {
    // Rotating laser security grid
    for (let i = 0; i < 4; i++) {
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xff1744, transparent: true, opacity: 0.8 })
      );
      beam.rotation.z = Math.PI / 2;
      beam.rotation.y = (i * Math.PI) / 4;
      beam.position.set(cx, 3.2 + (i % 2) * 1.1, cz);
      subSceneGroup.add(beam);
      subSceneAnimatables.push({ obj: beam, type: 'spinFlat', speed: i % 2 === 0 ? 1.2 : -1.2 });
    }
  }
}

function loadRegionSubScene(regionId) {
  if (activeSubSceneRegion === regionId) return;
  const region = regionById.get(regionId);
  if (!region) return;

  // Explicitly dispose all previous sub-scene GPU geometries, textures, and materials
  disposeGroup(subSceneGroup);
  subSceneAnimatables.length = 0;

  activeSubSceneRegion = regionId;
  activeRegionBadgeEl.textContent = `Region: ${region.name}`;

  const [cx, , cz] = region.position;

  // Attempt optional GLB sub-scene load; fall back cleanly to procedural sub-scene
  gltfLoader.load(
    `/models/${regionId}.glb`,
    (gltf) => {
      if (activeSubSceneRegion !== regionId) {
        disposeGroup(gltf.scene);
        return;
      }
      gltf.scene.position.set(cx, 0.4, cz);
      subSceneGroup.add(gltf.scene);
    },
    undefined,
    () => {
      if (activeSubSceneRegion !== regionId) return;
      buildProceduralSubScene(regionId, cx, cz);
    }
  );
}

function animateSubScene(t, delta) {
  for (const item of subSceneAnimatables) {
    if (item.type === 'spinBob') {
      item.obj.rotation.y += delta * item.speed;
      item.obj.rotation.x += delta * item.speed * 0.4;
      item.obj.position.y = item.baseY + Math.sin(t * 2.2) * 0.22;
    } else if (item.type === 'orbitRing') {
      item.obj.rotation.z += delta * item.speed;
      item.obj.rotation.y += delta * item.speed * 0.6;
    } else if (item.type === 'spinFlat') {
      item.obj.rotation.y += delta * item.speed;
    } else if (item.type === 'pulseFlame') {
      const s = 0.85 + Math.sin(t * 4 + item.phase) * 0.2;
      item.obj.scale.setScalar(s);
      item.obj.position.y = item.baseY + Math.sin(t * 3 + item.phase) * 0.12;
    }
  }
}

// ============================================================================
// Player State & Third-Person Avatar (GLTFLoader + Procedural Fallback)
// ============================================================================
const playerPos = new THREE.Vector3(0, 0, 8);
let playerYaw = 0;
let playerPitch = 0;
let thirdPerson = false;
let walkPhase = 0;

const playerAvatar = new THREE.Group();
playerAvatar.position.copy(playerPos);
playerAvatar.visible = false;
scene.add(playerAvatar);

const avatarLimbs = {
  leftArm: null,
  rightArm: null,
  leftLeg: null,
  rightLeg: null,
};

function buildProceduralAvatar(targetGroup, suitHex = 0x1e88e5, limbsOut = null) {
  const suitMat = new THREE.MeshStandardMaterial({ color: suitHex, roughness: 0.4 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xeceff1, roughness: 0.35 });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x00e5ff,
    emissive: 0x006064,
    roughness: 0.15,
    metalness: 0.6,
  });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.6 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.78, 0.36), suitMat);
  torso.position.y = 1.15;
  torso.castShadow = true;
  targetGroup.add(torso);

  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.2), bootMat);
  pack.position.set(0, 1.18, 0.26);
  pack.castShadow = true;
  targetGroup.add(pack);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), accentMat);
  head.position.y = 1.82;
  head.castShadow = true;
  targetGroup.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), visorMat);
  visor.position.set(0, 1.84, -0.22);
  targetGroup.add(visor);

  const armGeo = new THREE.BoxGeometry(0.18, 0.64, 0.18);
  armGeo.translate(0, -0.26, 0);

  const leftArm = new THREE.Mesh(armGeo, accentMat);
  leftArm.position.set(-0.44, 1.46, 0);
  leftArm.castShadow = true;
  targetGroup.add(leftArm);

  const rightArm = new THREE.Mesh(armGeo, accentMat);
  rightArm.position.set(0.44, 1.46, 0);
  rightArm.castShadow = true;
  targetGroup.add(rightArm);

  const legGeo = new THREE.BoxGeometry(0.22, 0.76, 0.22);
  legGeo.translate(0, -0.36, 0);

  const leftLeg = new THREE.Mesh(legGeo, bootMat);
  leftLeg.position.set(-0.18, 0.76, 0);
  leftLeg.castShadow = true;
  targetGroup.add(leftLeg);

  const rightLeg = new THREE.Mesh(legGeo, bootMat);
  rightLeg.position.set(0.18, 0.76, 0);
  rightLeg.castShadow = true;
  targetGroup.add(rightLeg);

  if (limbsOut) {
    limbsOut.leftArm = leftArm;
    limbsOut.rightArm = rightArm;
    limbsOut.leftLeg = leftLeg;
    limbsOut.rightLeg = rightLeg;
  }
}

// Attempt to load external GLB avatar; fall back cleanly to procedural explorer avatar
gltfLoader.load(
  '/models/avatar.glb',
  (gltf) => {
    const model = gltf.scene;
    model.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    playerAvatar.add(model);
  },
  undefined,
  () => {
    buildProceduralAvatar(playerAvatar, 0x1e88e5, avatarLimbs);
  }
);

// ============================================================================
// Live Top-Down Orthographic Map, Thumbnails & Minimap Texture
// ============================================================================
const mapCam = new THREE.OrthographicCamera(
  -WORLD / 2,
  WORLD / 2,
  WORLD / 2,
  -WORLD / 2,
  1,
  500
);
mapCam.position.set(0, 200, 0);
mapCam.up.set(0, 0, -1); // -Z (North) points up on the map
mapCam.lookAt(0, 0, 0);

function worldToMap(x, z) {
  return {
    u: (x + WORLD / 2) / WORLD,
    v: (z + WORLD / 2) / WORLD,
  };
}

function renderMapImage() {
  const size = 1024;
  const rt = new THREE.WebGLRenderTarget(size, size);

  // Temporarily disable fog and hide floating 3D label sprites for a clean top-down render
  const savedFog = scene.fog;
  const savedAvatarVis = playerAvatar.visible;
  scene.fog = null;
  playerAvatar.visible = false;
  for (const sprite of regionSprites.values()) {
    sprite.visible = false;
  }

  renderer.setRenderTarget(rt);
  renderer.render(scene, mapCam);
  renderer.setRenderTarget(null);

  scene.fog = savedFog;
  playerAvatar.visible = savedAvatarVis;
  for (const sprite of regionSprites.values()) {
    sprite.visible = true;
  }

  // Read RGBA pixels and flip rows vertically onto an offscreen 2D canvas
  const pixels = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixels);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(size, size);
  const rowBytes = size * 4;

  for (let y = 0; y < size; y++) {
    const srcStart = (size - 1 - y) * rowBytes;
    const dstStart = y * rowBytes;
    imgData.data.set(pixels.subarray(srcStart, srcStart + rowBytes), dstStart);
  }

  ctx.putImageData(imgData, 0, 0);
  mapImageEl.src = canvas.toDataURL();

  // Draw the top-down map onto the corner minimap canvas
  minimapCtx.clearRect(0, 0, minimapCanvasEl.width, minimapCanvasEl.height);
  minimapCtx.drawImage(canvas, 0, 0, minimapCanvasEl.width, minimapCanvasEl.height);

  // Crop a 128x128 preview thumbnail around each region's (u, v) coordinate
  const thumbSize = 128;
  const cropSize = 160;
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbSize;
  thumbCanvas.height = thumbSize;
  const thumbCtx = thumbCanvas.getContext('2d');

  for (const r of regions) {
    const { u, v } = worldToMap(r.position[0], r.position[2]);
    const sx = THREE.MathUtils.clamp(u * size - cropSize / 2, 0, size - cropSize);
    const sy = THREE.MathUtils.clamp(v * size - cropSize / 2, 0, size - cropSize);
    thumbCtx.clearRect(0, 0, thumbSize, thumbSize);
    thumbCtx.drawImage(canvas, sx, sy, cropSize, cropSize, 0, 0, thumbSize, thumbSize);
    r.thumbnail = thumbCanvas.toDataURL();
  }

  rt.dispose();
}

// ============================================================================
// Zoom & Pan on Full Map Viewport
// ============================================================================
let mapZoom = 1;
let mapPanX = 0;
let mapPanY = 0;
let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panOriginX = 0;
let panOriginY = 0;

function applyMapTransform() {
  const viewportSize = mapViewportEl.clientWidth || 1;
  const maxPan = ((mapZoom - 1) * viewportSize) / 2;
  mapPanX = THREE.MathUtils.clamp(mapPanX, -maxPan, maxPan);
  mapPanY = THREE.MathUtils.clamp(mapPanY, -maxPan, maxPan);
  mapWrapEl.style.transform = `translate(${mapPanX}px, ${mapPanY}px) scale(${mapZoom})`;
}

function resetMapView() {
  mapZoom = 1;
  mapPanX = 0;
  mapPanY = 0;
  applyMapTransform();
}

mapViewportEl.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const zoomDelta = -e.deltaY * 0.0015;
    mapZoom = THREE.MathUtils.clamp(mapZoom + zoomDelta, 1, 3.5);
    applyMapTransform();
  },
  { passive: false }
);

mapViewportEl.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.marker')) return;
  isPanning = true;
  panStartX = e.clientX;
  panStartY = e.clientY;
  panOriginX = mapPanX;
  panOriginY = mapPanY;
  mapViewportEl.classList.add('panning');
  mapViewportEl.setPointerCapture?.(e.pointerId);
});

mapViewportEl.addEventListener('pointermove', (e) => {
  if (!isPanning) return;
  mapPanX = panOriginX + (e.clientX - panStartX);
  mapPanY = panOriginY + (e.clientY - panStartY);
  applyMapTransform();
});

function endPan() {
  if (!isPanning) return;
  isPanning = false;
  mapViewportEl.classList.remove('panning');
}

mapViewportEl.addEventListener('pointerup', endPan);
mapViewportEl.addEventListener('pointercancel', endPan);

resetZoomBtn.addEventListener('click', resetMapView);

// ============================================================================
// World <-> Map UI, Hover Tooltips, Search & Category Filters
// ============================================================================
let mapOpen = false;
let selected = null;
let busy = false;
let defaultTravelMode = 'fade'; // 'fade' | 'fly'
let searchQuery = '';
let activeCategory = 'All';

const markerItems = [];

function positionTooltip(clientX, clientY) {
  const offset = 16;
  const ttWidth = tooltipEl.offsetWidth || 220;
  const ttHeight = tooltipEl.offsetHeight || 76;
  const x = Math.min(clientX + offset, window.innerWidth - ttWidth - 12);
  const y = Math.min(clientY + offset, window.innerHeight - ttHeight - 12);
  tooltipEl.style.left = `${Math.max(12, x)}px`;
  tooltipEl.style.top = `${Math.max(12, y)}px`;
}

// Populate clickable full-map markers and corner minimap dots
for (const r of regions) {
  const { u, v } = worldToMap(r.position[0], r.position[2]);
  const pinColor = r.locked ? '#888' : r.color;

  const marker = document.createElement('div');
  marker.className = 'marker';
  marker.style.left = `${u * 100}%`;
  marker.style.top = `${v * 100}%`;
  marker.style.background = pinColor;
  marker.innerHTML = `<span>${r.name}</span>`;

  marker.addEventListener('click', () => showDetails(r));

  marker.addEventListener('mouseenter', (e) => {
    ttThumbEl.src = r.thumbnail || '';
    ttNameEl.textContent = r.name;
    ttMetaEl.textContent = `${r.category} · ${r.locked ? 'Locked' : `${r.players} online`}`;
    tooltipEl.classList.remove('hidden');
    positionTooltip(e.clientX, e.clientY);
  });

  marker.addEventListener('mousemove', (e) => {
    positionTooltip(e.clientX, e.clientY);
  });

  marker.addEventListener('mouseleave', () => {
    tooltipEl.classList.add('hidden');
  });

  markersEl.appendChild(marker);
  markerItems.push({ region: r, el: marker });

  const miniDot = document.createElement('div');
  miniDot.className = 'minimap-dot';
  miniDot.style.left = `${u * 100}%`;
  miniDot.style.top = `${v * 100}%`;
  miniDot.style.background = pinColor;
  minimapMarkersEl.appendChild(miniDot);
}

function filterMarkers() {
  const q = searchQuery.trim().toLowerCase();
  for (const { region, el } of markerItems) {
    const matchesSearch =
      !q ||
      region.name.toLowerCase().includes(q) ||
      region.description.toLowerCase().includes(q);
    const matchesCategory =
      activeCategory === 'All' || region.category === activeCategory;
    el.classList.toggle('hidden', !(matchesSearch && matchesCategory));
  }
}

mapSearchEl.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  filterMarkers();
});

for (const btn of filterBtns) {
  btn.addEventListener('click', () => {
    for (const b of filterBtns) {
      b.classList.toggle('active', b === btn);
    }
    activeCategory = btn.dataset.cat;
    filterMarkers();
  });
}

function showDetails(r) {
  selected = r;
  detailsEl.classList.remove('hidden');
  titleEl.textContent = r.name;
  infoEl.textContent = `${r.category} · ${r.players} online`;
  descEl.textContent = r.description;
  teleportBtn.disabled = r.locked;
  flyBtn.disabled = r.locked;
}

function toggleMap() {
  mapOpen = !mapOpen;
  mapPanelEl.classList.toggle('hidden', !mapOpen);
  minimapBoxEl.classList.toggle('hidden', mapOpen);
  syncTouchUI();

  if (mapOpen) {
    if (controls.isLocked) {
      controls.unlock();
    }
    renderMapImage();
    applyMapTransform();
    updatePlayerIcon();
  } else {
    detailsEl.classList.add('hidden');
    tooltipEl.classList.add('hidden');
  }
}

minimapBoxEl.addEventListener('click', () => {
  if (!mapOpen) {
    toggleMap();
  }
});

function updatePlayerIcon() {
  const { u, v } = worldToMap(playerPos.x, playerPos.z);
  const headingDeg = (-playerYaw * 180) / Math.PI;
  const leftPct = `${u * 100}%`;
  const topPct = `${v * 100}%`;
  const transformVal = `translate(-50%, -50%) rotate(${headingDeg}deg)`;

  minimapPlayerEl.style.left = leftPct;
  minimapPlayerEl.style.top = topPct;
  minimapPlayerEl.style.transform = transformVal;

  if (mapOpen) {
    playerIconEl.style.left = leftPct;
    playerIconEl.style.top = topPct;
    playerIconEl.style.transform = transformVal;
  }
}

closeBtn.addEventListener('click', () => {
  detailsEl.classList.add('hidden');
});

teleportBtn.addEventListener('click', () => {
  if (!selected) return;
  if (defaultTravelMode === 'fly') {
    flyTo(selected);
  } else {
    teleportTo(selected);
  }
});

flyBtn.addEventListener('click', () => {
  if (selected) {
    flyTo(selected);
  }
});

// ============================================================================
// Camera View Mode Toggle (1st Person <-> 3rd Person) & Travel Mode Toggle
// ============================================================================
const tpOffset = new THREE.Vector3();
const tpDesiredPos = new THREE.Vector3();
const tpLookTarget = new THREE.Vector3();
const yAxis = new THREE.Vector3(0, 1, 0);

function snapCameraToPlayer() {
  playerAvatar.position.copy(playerPos);
  playerAvatar.rotation.y = playerYaw;

  if (thirdPerson) {
    tpOffset.set(0, 3.4, 6.5).applyAxisAngle(yAxis, playerYaw);
    camera.position.copy(playerPos).add(tpOffset);
    tpLookTarget.set(playerPos.x, playerPos.y + 1.5, playerPos.z);
    camera.lookAt(tpLookTarget);
  } else {
    camera.position.set(playerPos.x, playerPos.y + EYE_HEIGHT, playerPos.z);
    camera.rotation.set(playerPitch, playerYaw, 0, 'YXZ');
  }
}

function toggleCameraView() {
  thirdPerson = !thirdPerson;
  playerAvatar.visible = thirdPerson;
  toggleViewBtn.textContent = thirdPerson ? 'View: 3rd Person' : 'View: 1st Person';
  if (!thirdPerson) {
    playerPitch = THREE.MathUtils.clamp(playerPitch, -1.2, 1.2);
  }
  snapCameraToPlayer();
}

toggleViewBtn.addEventListener('click', toggleCameraView);

toggleTravelBtn.addEventListener('click', () => {
  defaultTravelMode = defaultTravelMode === 'fade' ? 'fly' : 'fade';
  toggleTravelBtn.textContent =
    defaultTravelMode === 'fade' ? 'Travel: Fade' : 'Travel: Smooth Flight';
});

// ============================================================================
// Safe Pointer Lock, Fade Teleport & Smooth Curved Flight
// ============================================================================
const controls = new PointerLockControls(camera, renderer.domElement);

function safeLockControls() {
  try {
    if (typeof renderer.domElement.requestPointerLock === 'function') {
      const p = renderer.domElement.requestPointerLock();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
      return;
    }
    const p = controls.lock();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // Ignore pointer-lock errors in embedded browsers
  }
}

function shortestAngleDiff(from, to) {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function teleportTo(r) {
  if (busy || !r || r.locked) return;
  busy = true;

  if (socket.connected) {
    socket.emit('teleport', r.id);
  }

  fadeEl.classList.add('on');
  await wait(450);

  playerPos.set(r.position[0], 0, r.position[2]);
  playerYaw = THREE.MathUtils.degToRad(r.yaw);
  playerPitch = 0;
  snapCameraToPlayer();
  loadRegionSubScene(r.id);

  if (mapOpen) {
    toggleMap();
  }

  await wait(100);
  fadeEl.classList.remove('on');
  busy = false;
  updatePlayerIcon();

  safeLockControls();
}

let flight = null;

function flyTo(r) {
  if (busy || !r || r.locked) return;
  busy = true;

  if (socket.connected) {
    socket.emit('teleport', r.id);
  }

  if (mapOpen) {
    toggleMap();
  }
  if (controls.isLocked) {
    controls.unlock();
  }

  const start = new THREE.Vector3(playerPos.x, EYE_HEIGHT, playerPos.z);
  const end = new THREE.Vector3(r.position[0], EYE_HEIGHT, r.position[2]);
  const mid = new THREE.Vector3((start.x + end.x) / 2, 28, (start.z + end.z) / 2);

  flight = {
    region: r,
    curve: new THREE.CatmullRomCurve3([start, mid, end]),
    elapsed: 0,
    duration: 1.6,
    startYaw: playerYaw,
    targetYaw: THREE.MathUtils.degToRad(r.yaw),
  };
}

function updateFlight(delta) {
  if (!flight) return;

  flight.elapsed += delta;
  const rawT = Math.min(flight.elapsed / flight.duration, 1);
  const eased =
    rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

  const pt = flight.curve.getPoint(eased);
  playerPos.set(pt.x, Math.max(0, pt.y - EYE_HEIGHT), pt.z);

  const yawDiff = shortestAngleDiff(flight.startYaw, flight.targetYaw);
  playerYaw = flight.startYaw + yawDiff * eased;
  playerPitch = 0;

  playerAvatar.position.copy(playerPos);
  playerAvatar.rotation.y = playerYaw;

  if (thirdPerson) {
    tpOffset.set(0, 3.4, 6.5).applyAxisAngle(yAxis, playerYaw);
    tpDesiredPos.copy(playerPos).add(tpOffset);
    camera.position.lerp(tpDesiredPos, Math.min(1, delta * 10));
    tpLookTarget.set(playerPos.x, playerPos.y + 1.5, playerPos.z);
    camera.lookAt(tpLookTarget);
  } else {
    camera.position.copy(pt);
    camera.rotation.set(0, playerYaw, 0, 'YXZ');
  }

  if (rawT >= 1) {
    const dest = flight.region;
    playerPos.set(dest.position[0], 0, dest.position[2]);
    playerYaw = THREE.MathUtils.degToRad(dest.yaw);
    playerPitch = 0;
    flight = null;
    busy = false;
    snapCameraToPlayer();
    loadRegionSubScene(dest.id);
    updatePlayerIcon();
  }
}

// ============================================================================
// Socket.IO Multiplayer Client (Port 3086)
// ============================================================================
const remotePlayers = new Map();
let mySocketId = null;

function colorFromId(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return new THREE.Color(`hsl(${hue}, 78%, 55%)`).getHex();
}

function createPlayerNameSprite(shortId) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.beginPath();
  ctx.roundRect(4, 4, 248, 56, 14);
  ctx.fillStyle = 'rgba(12, 18, 28, 0.8)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#80deea';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Player ${shortId}`, 128, 32);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })
  );
  sprite.scale.set(2.4, 0.6, 1);
  sprite.position.set(0, 2.55, 0);
  return sprite;
}

function addRemotePlayer(id, data) {
  if (!id || id === mySocketId || remotePlayers.has(id)) return;

  const group = new THREE.Group();
  buildProceduralAvatar(group, colorFromId(id));
  group.add(createPlayerNameSprite(id.slice(0, 5)));

  const startPos = Array.isArray(data?.pos)
    ? new THREE.Vector3(data.pos[0], data.pos[1], data.pos[2])
    : new THREE.Vector3(0, 0, 8);
  const startYaw = Number(data?.yaw) || 0;

  group.position.copy(startPos);
  group.rotation.y = startYaw;
  scene.add(group);

  remotePlayers.set(id, {
    mesh: group,
    targetPos: startPos.clone(),
    targetYaw: startYaw,
  });
}

function removeRemotePlayer(id) {
  const entry = remotePlayers.get(id);
  if (!entry) return;
  scene.remove(entry.mesh);
  disposeGroup(entry.mesh);
  remotePlayers.delete(id);
}

function updateNetStatusBadge(connected) {
  if (connected) {
    const total = remotePlayers.size + 1;
    netStatusEl.textContent = `Online · ${total} ${total === 1 ? 'player' : 'players'}`;
    netStatusEl.classList.add('online');
    netStatusEl.classList.remove('offline');
  } else {
    netStatusEl.textContent = 'Offline';
    netStatusEl.classList.add('offline');
    netStatusEl.classList.remove('online');
  }
}

function applyLiveCounts(counts) {
  if (!counts) return;
  for (const r of regions) {
    const live = counts[r.id] || 0;
    r.players = r.basePlayers + live;
    updateRegionSprite(r);
  }
  // Refresh open region details card if visible
  if (selected && !detailsEl.classList.contains('hidden')) {
    infoEl.textContent = `${selected.category} · ${selected.players} online`;
  }
}

const socket = io('http://localhost:3086', {
  reconnectionAttempts: 5,
});

socket.on('connect', () => {
  mySocketId = socket.id;
  updateNetStatusBadge(true);
});

socket.on('disconnect', () => {
  updateNetStatusBadge(false);
  for (const id of Array.from(remotePlayers.keys())) {
    removeRemotePlayer(id);
  }
});

socket.on('connect_error', () => {
  updateNetStatusBadge(false);
});

socket.on('init', ({ id, players: serverPlayers, counts }) => {
  mySocketId = id;
  for (const [pid, pdata] of Object.entries(serverPlayers || {})) {
    if (pid !== mySocketId) {
      addRemotePlayer(pid, pdata);
    }
  }
  updateNetStatusBadge(true);
  applyLiveCounts(counts);
});

socket.on('joined', (id, data) => {
  addRemotePlayer(id, data);
  updateNetStatusBadge(true);
});

socket.on('moved', (id, data) => {
  const entry = remotePlayers.get(id);
  if (!entry || !data) return;
  if (Array.isArray(data.pos) && data.pos.length >= 3) {
    entry.targetPos.set(data.pos[0], data.pos[1], data.pos[2]);
  }
  if (typeof data.yaw === 'number') {
    entry.targetYaw = data.yaw;
  }
});

socket.on('left', (id) => {
  removeRemotePlayer(id);
  updateNetStatusBadge(socket.connected);
});

socket.on('counts', (counts) => {
  applyLiveCounts(counts);
});

// Broadcast local player movement at 10 Hz whenever position or yaw changes
let lastSentX = playerPos.x;
let lastSentY = playerPos.y;
let lastSentZ = playerPos.z;
let lastSentYaw = playerYaw;

setInterval(() => {
  if (!socket.connected) return;
  const moved =
    Math.abs(playerPos.x - lastSentX) > 0.01 ||
    Math.abs(playerPos.y - lastSentY) > 0.01 ||
    Math.abs(playerPos.z - lastSentZ) > 0.01 ||
    Math.abs(playerYaw - lastSentYaw) > 0.01;

  if (moved) {
    lastSentX = playerPos.x;
    lastSentY = playerPos.y;
    lastSentZ = playerPos.z;
    lastSentYaw = playerYaw;
    socket.emit('move', {
      pos: [playerPos.x, playerPos.y, playerPos.z],
      yaw: playerYaw,
    });
  }
}, 100);

// ============================================================================
// Mobile & Touch Controls (nipplejs + Touch-Drag Look)
// ============================================================================
const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
let touchMode = 'auto'; // 'auto' | 'on' | 'off'
let joystickManager = null;
const touchMove = { f: 0, s: 0 };

function isTouchUIActive() {
  if (touchMode === 'on') return true;
  if (touchMode === 'off') return false;
  return hasTouch;
}

function initJoystick() {
  if (joystickManager) return;
  joystickManager = nipplejs.create({
    zone: joystickZoneEl,
    mode: 'static',
    position: { left: '65px', bottom: '65px' },
    color: '#4fc3f7',
  });

  joystickManager.on('move', (evt, data) => {
    const payload = data || evt?.data;
    if (payload && payload.vector) {
      touchMove.f = payload.vector.y;
      touchMove.s = payload.vector.x;
    }
  });

  joystickManager.on('end', () => {
    touchMove.f = 0;
    touchMove.s = 0;
  });
}

function syncTouchUI() {
  const show = isTouchUIActive() && !mapOpen;
  touchControlsEl.classList.toggle('hidden', !show);
  if (show) {
    initJoystick();
  } else {
    touchMove.f = 0;
    touchMove.s = 0;
  }
}

toggleTouchBtn.addEventListener('click', () => {
  if (touchMode === 'auto') {
    touchMode = 'on';
    toggleTouchBtn.textContent = 'Touch UI: On';
  } else if (touchMode === 'on') {
    touchMode = 'off';
    toggleTouchBtn.textContent = 'Touch UI: Off';
  } else {
    touchMode = 'auto';
    toggleTouchBtn.textContent = 'Touch UI: Auto';
  }
  syncTouchUI();
});

let lookDragging = false;
let lookLastX = 0;
let lookLastY = 0;

touchLookZoneEl.addEventListener('pointerdown', (e) => {
  lookDragging = true;
  lookLastX = e.clientX;
  lookLastY = e.clientY;
  touchLookZoneEl.setPointerCapture?.(e.pointerId);
});

touchLookZoneEl.addEventListener('pointermove', (e) => {
  if (!lookDragging || mapOpen || flight) return;
  const dx = e.clientX - lookLastX;
  const dy = e.clientY - lookLastY;
  lookLastX = e.clientX;
  lookLastY = e.clientY;

  playerYaw -= dx * 0.005;
  playerPitch = THREE.MathUtils.clamp(playerPitch - dy * 0.004, -1.2, 1.2);
});

function endTouchLook() {
  lookDragging = false;
}

touchLookZoneEl.addEventListener('pointerup', endTouchLook);
touchLookZoneEl.addEventListener('pointercancel', endTouchLook);

// ============================================================================
// Player Controls, Movement & 3D Beacon Raycasting
// ============================================================================
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (controls.isLocked || mapOpen || flight) return;

  pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;

  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(beacons, false);

  if (hits.length > 0) {
    if (!mapOpen) {
      toggleMap();
    }
    showDetails(hits[0].object.userData.region);
  }
});

renderer.domElement.addEventListener('click', () => {
  if (!mapOpen && !controls.isLocked && !flight) {
    safeLockControls();
  }
});

document.addEventListener('mousemove', (e) => {
  if (thirdPerson && controls.isLocked && !mapOpen && !flight) {
    playerYaw -= e.movementX * 0.0022;
    playerPitch = THREE.MathUtils.clamp(playerPitch - e.movementY * 0.0022, -0.45, 0.75);
  }
});

const keys = new Set();

window.addEventListener('keydown', (e) => {
  if (document.activeElement === mapSearchEl) return;

  if (e.code === 'KeyM' && !e.repeat) {
    toggleMap();
    return;
  }
  if (e.code === 'KeyV' && !e.repeat && !mapOpen) {
    toggleCameraView();
    return;
  }
  keys.add(e.code);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  touchMove.f = 0;
  touchMove.s = 0;
});

function movePlayer(delta) {
  if (!thirdPerson && controls.isLocked) {
    playerYaw = camera.rotation.y;
    playerPitch = camera.rotation.x;
  }

  const speed = keys.has('ShiftLeft') ? 14 : 7;
  const keyForward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const keyRight = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);

  let moveForward = keyForward + touchMove.f;
  let moveRight = keyRight + touchMove.s;

  const mag = Math.hypot(moveForward, moveRight);
  if (mag > 1) {
    moveForward /= mag;
    moveRight /= mag;
  }

  const moveSpeed = Math.min(mag, 1) * speed;

  if (mag > 0.01) {
    const forwardX = -Math.sin(playerYaw);
    const forwardZ = -Math.cos(playerYaw);
    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    const dx = (forwardX * moveForward + rightX * moveRight) * speed * delta;
    const dz = (forwardZ * moveForward + rightZ * moveRight) * speed * delta;

    playerPos.x = THREE.MathUtils.clamp(playerPos.x + dx, -BOUND_LIMIT, BOUND_LIMIT);
    playerPos.z = THREE.MathUtils.clamp(playerPos.z + dz, -BOUND_LIMIT, BOUND_LIMIT);

    // Auto-switch region sub-scene if the player walks within radius 12 of an unlocked region
    for (const r of regions) {
      if (r.locked || r.id === activeSubSceneRegion) continue;
      if (Math.hypot(playerPos.x - r.position[0], playerPos.z - r.position[2]) <= 12) {
        loadRegionSubScene(r.id);
        break;
      }
    }
  }

  playerPos.y = 0;
  playerAvatar.position.copy(playerPos);

  if (thirdPerson) {
    const targetAvatarYaw =
      mag > 0.05
        ? Math.atan2(
            -(Math.cos(playerYaw) * moveRight - Math.sin(playerYaw) * moveForward),
            -(-Math.sin(playerYaw) * moveRight - Math.cos(playerYaw) * moveForward)
          )
        : playerYaw;
    const yawDelta = shortestAngleDiff(playerAvatar.rotation.y, targetAvatarYaw);
    playerAvatar.rotation.y += yawDelta * Math.min(1, delta * 10);

    if (avatarLimbs.leftLeg && avatarLimbs.rightLeg) {
      if (moveSpeed > 0.2) {
        walkPhase += delta * moveSpeed * 1.4;
        const swing = Math.sin(walkPhase) * 0.65;
        avatarLimbs.leftLeg.rotation.x = swing;
        avatarLimbs.rightLeg.rotation.x = -swing;
        avatarLimbs.leftArm.rotation.x = -swing * 0.8;
        avatarLimbs.rightArm.rotation.x = swing * 0.8;
      } else {
        const damp = Math.max(0, 1 - delta * 10);
        avatarLimbs.leftLeg.rotation.x *= damp;
        avatarLimbs.rightLeg.rotation.x *= damp;
        avatarLimbs.leftArm.rotation.x *= damp;
        avatarLimbs.rightArm.rotation.x *= damp;
      }
    }

    tpOffset.set(0, 3.4, 6.5).applyAxisAngle(yAxis, playerYaw);
    tpDesiredPos.copy(playerPos).add(tpOffset);
    camera.position.lerp(tpDesiredPos, Math.min(1, delta * 8));
    tpLookTarget.set(playerPos.x, playerPos.y + 1.5, playerPos.z);
    camera.lookAt(tpLookTarget);
  } else {
    camera.position.set(playerPos.x, playerPos.y + EYE_HEIGHT, playerPos.z);
    if (!controls.isLocked) {
      camera.rotation.set(playerPitch, playerYaw, 0, 'YXZ');
    }
  }
}

// ============================================================================
// Initial Sub-Scene, Minimap Render, Touch UI Sync & Animation Loop
// ============================================================================
loadRegionSubScene('plaza');
renderMapImage();
updatePlayerIcon();
syncTouchUI();

const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;

  if (flight) {
    updateFlight(delta);
  } else if (!mapOpen) {
    movePlayer(delta);
  }

  // Smoothly interpolate remote multiplayer avatars
  for (const entry of remotePlayers.values()) {
    entry.mesh.position.lerp(entry.targetPos, 0.18);
    entry.mesh.rotation.y +=
      shortestAngleDiff(entry.mesh.rotation.y, entry.targetYaw) * 0.18;
  }

  // Animate active region sub-scene props
  animateSubScene(t, delta);

  // Always update minimap player arrow (and full map arrow when open)
  updatePlayerIcon();

  // Pulse beacon opacity smoothly
  for (let i = 0; i < beacons.length; i++) {
    beacons[i].material.opacity = 0.45 + Math.sin(t * 2 + i) * 0.15;
  }

  renderer.render(scene, camera);
});

window.updateRegionSprite = updateRegionSprite;
