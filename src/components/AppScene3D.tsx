import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type SceneTheme = 'landing' | 'library' | 'recall' | 'planner' | 'downloads' | 'mobile' | 'predict' | 'rooms' | 'workspace';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

const THEME_CONFIG: Record<
  SceneTheme,
  { bg: number; fogDensity: number; keyColor: number; rimColor: number; motePalette: number[] }
> = {
  landing: {
    bg: 0x0b2430,
    fogDensity: 0.044,
    keyColor: 0xffe6bd,
    rimColor: 0x4cc4d4,
    motePalette: [0x7dd3d8, 0xfde68a, 0xa7f3d0, 0xbae6fd],
  },
  library: {
    bg: 0x0c2732,
    fogDensity: 0.046,
    keyColor: 0xffebd1,
    rimColor: 0x52c4cf,
    motePalette: [0x7dd3d8, 0xfbbf24, 0xc7d2fe, 0x99f6e4],
  },
  recall: {
    bg: 0x0c2033,
    fogDensity: 0.046,
    keyColor: 0xffdfc2,
    rimColor: 0x34d399,
    motePalette: [0x6ee7b7, 0x7dd3fc, 0xfde68a, 0xa7f3d0],
  },
  planner: {
    bg: 0x0b252e,
    fogDensity: 0.048,
    keyColor: 0xffe6bd,
    rimColor: 0x52c4cf,
    motePalette: [0x7dd3d8, 0xfde68a, 0xa7f3d0, 0xbae6fd],
  },
  predict: {
    bg: 0x0e1f33,
    fogDensity: 0.045,
    keyColor: 0xfde68a,
    rimColor: 0x60a5fa,
    motePalette: [0xfbbf24, 0x93c5fd, 0xfecaca, 0x7dd3d8],
  },
  rooms: {
    bg: 0x0d2630,
    fogDensity: 0.045,
    keyColor: 0xffe4bd,
    rimColor: 0x38bdf8,
    motePalette: [0x7dd3fc, 0x6ee7b7, 0xfde68a, 0xc4b5fd],
  },
  downloads: {
    bg: 0x0c2434,
    fogDensity: 0.046,
    keyColor: 0xffe9c7,
    rimColor: 0x2dd4bf,
    motePalette: [0x5eead4, 0xfde68a, 0x7dd3fc, 0xc7d2fe],
  },
  mobile: {
    bg: 0x0b2236,
    fogDensity: 0.045,
    keyColor: 0xffe4bd,
    rimColor: 0x38bdf8,
    motePalette: [0x38bdf8, 0x34d399, 0xfde68a, 0x99f6e4],
  },
  workspace: {
    bg: 0x0d232c,
    fogDensity: 0.056,
    keyColor: 0xffe8cc,
    rimColor: 0x38a3b5,
    motePalette: [0x67e8f9, 0xfde68a, 0x99f6e4, 0xbae6fd],
  },
};

function createBookGroup(width: number, height: number, depth: number, coverHex: number, accentHex: number): THREE.Group {
  const g = new THREE.Group();
  const coverMat = new THREE.MeshStandardMaterial({ color: coverHex, roughness: 0.6, metalness: 0.08 });
  const pageMat = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.9, metalness: 0.02 });
  const goldMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.25, metalness: 0.88 });
  const t = height * 0.14;

  const bottom = new THREE.Mesh(new THREE.BoxGeometry(width, t, depth), coverMat);
  bottom.position.y = t / 2;
  g.add(bottom);

  const top = new THREE.Mesh(new THREE.BoxGeometry(width, t, depth), coverMat);
  top.position.y = height - t / 2;
  g.add(top);

  const pages = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, height - t * 2, depth * 0.94), pageMat);
  pages.position.set(width * 0.02, height / 2, 0);
  g.add(pages);

  const spine = new THREE.Mesh(new THREE.BoxGeometry(t * 1.15, height, depth), coverMat);
  spine.position.set(-width / 2 + t * 0.45, height / 2, 0);
  g.add(spine);

  for (const offset of [-0.3, 0.3]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(t * 1.28, height * 0.12, depth * 1.015), goldMat);
    band.position.set(-width / 2 + t * 0.45, height / 2 + height * offset, 0);
    g.add(band);
  }

  const ribbon = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.09, t * 0.25, depth * 0.24),
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.72, metalness: 0.05 }),
  );
  ribbon.position.set(width * 0.2, height * 0.25, depth * 0.56);
  ribbon.rotation.x = 0.28;
  g.add(ribbon);
  return g;
}

function createDialFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const grad = ctx.createRadialGradient(cx, cy, 16, cx, cy, size / 2);
    grad.addColorStop(0, 'rgba(125, 211, 216, 0.22)');
    grad.addColorStop(0.6, 'rgba(15, 76, 92, 0.08)');
    grad.addColorStop(1, 'rgba(12, 37, 46, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(148, 220, 226, 0.28)';
    ctx.lineWidth = 1.5;
    for (const r of [85, 145, 210]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const inner = i % 2 === 0 ? 196 : 204;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * 214, cy + Math.sin(a) * 214);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildLibraryGroup(): THREE.Group {
  const root = new THREE.Group();
  root.position.set(3.4, 0.4, -2.0);

  const brassMat = new THREE.MeshPhysicalMaterial({ color: 0xd4a45c, metalness: 0.9, roughness: 0.22, clearcoat: 0.35 });
  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    roughness: 0.14,
    metalness: 0.2,
    transmission: 0.35,
    thickness: 0.6,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.35,
  });

  // Floating armillary ring frame
  const armRingA = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.045, 18, 90), brassMat);
  armRingA.rotation.set(0.45, 0.2, 0.15);
  armRingA.name = 'spinY';
  root.add(armRingA);

  const armRingB = new THREE.Mesh(
    new THREE.TorusGeometry(2.35, 0.036, 16, 72),
    new THREE.MeshPhysicalMaterial({ color: 0x2c8c99, metalness: 0.72, roughness: 0.3 }),
  );
  armRingB.rotation.set(-0.55, 0.4, 0.2);
  armRingB.name = 'spinX';
  root.add(armRingB);

  // Central luminous knowledge prism cluster
  const prismCore = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), crystalMat);
  prismCore.name = 'floatSpin';
  root.add(prismCore);

  const prismWire = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.38, 0),
    new THREE.MeshBasicMaterial({ color: 0x99f6e4, wireframe: true, transparent: true, opacity: 0.35 }),
  );
  prismWire.name = 'floatSpinRev';
  root.add(prismWire);

  // Floating hardcover books framing the scene
  const bookA = createBookGroup(2.1, 0.4, 1.48, 0x164e63, 0xd4a45c);
  bookA.position.set(-8.6, -2.1, -0.8);
  bookA.rotation.set(0.22, 0.65, -0.08);
  bookA.name = 'bobA';
  root.add(bookA);

  const bookB = createBookGroup(1.85, 0.34, 1.32, 0x1e3a5f, 0xfbbf24);
  bookB.position.set(-8.3, -1.68, -0.7);
  bookB.rotation.set(0.22, 0.35, -0.03);
  bookB.name = 'bobA2';
  root.add(bookB);

  const bookC = createBookGroup(1.75, 0.35, 1.25, 0x134e4a, 0xd4a45c);
  bookC.position.set(1.9, -2.2, 0.8);
  bookC.rotation.set(-0.15, -0.68, 0.14);
  bookC.name = 'bobB';
  root.add(bookC);

  return root;
}

function buildRecallGroup(): THREE.Group {
  const root = new THREE.Group();
  root.position.set(2.6, 0.3, -2.0);

  const coreMat = new THREE.MeshPhysicalMaterial({
    color: 0x047857,
    roughness: 0.25,
    metalness: 0.3,
    clearcoat: 0.75,
    emissive: 0x064e3b,
    emissiveIntensity: 0.55,
  });
  const center = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 2), coreMat);
  center.name = 'floatSpin';
  root.add(center);

  // Orbiting memory synapse nodes & curved links
  const nodeGeo = new THREE.SphereGeometry(0.26, 20, 20);
  const palette = [0x10b981, 0x38bdf8, 0xf59e0b, 0x34d399, 0x7dd3fc, 0xfbbf24];
  const nodePositions = [
    new THREE.Vector3(-2.6, 1.4, 0.6),
    new THREE.Vector3(2.4, 1.7, -0.5),
    new THREE.Vector3(-1.8, -1.6, 1.2),
    new THREE.Vector3(2.7, -1.1, 0.9),
    new THREE.Vector3(0.4, 2.3, -1.4),
    new THREE.Vector3(-4.2, 0.2, -1.5),
  ];

  nodePositions.forEach((pos, idx) => {
    const mat = new THREE.MeshStandardMaterial({
      color: palette[idx % palette.length],
      emissive: palette[idx % palette.length],
      emissiveIntensity: 0.45,
      roughness: 0.26,
      metalness: 0.5,
    });
    const sphere = new THREE.Mesh(nodeGeo, mat);
    sphere.position.copy(pos);
    sphere.name = `bob_${idx}`;
    root.add(sphere);

    const mid = pos.clone().multiplyScalar(0.5);
    mid.y += idx % 2 === 0 ? 0.55 : -0.45;
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), mid, pos);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 24, 0.024, 8, false),
      new THREE.MeshBasicMaterial({ color: 0x99f6e4, transparent: true, opacity: 0.45 }),
    );
    root.add(tube);
  });

  const ringA = new THREE.Mesh(
    new THREE.TorusGeometry(3.4, 0.038, 16, 84),
    new THREE.MeshStandardMaterial({ color: 0x34d399, metalness: 0.8, roughness: 0.25 }),
  );
  ringA.rotation.set(1.15, 0.35, 0);
  ringA.name = 'spinY';
  root.add(ringA);

  const ringB = new THREE.Mesh(
    new THREE.TorusGeometry(4.1, 0.028, 14, 84),
    new THREE.MeshStandardMaterial({ color: 0x7dd3fc, metalness: 0.72, roughness: 0.3 }),
  );
  ringB.rotation.set(0.45, -0.5, 0.2);
  ringB.name = 'spinX';
  root.add(ringB);

  return root;
}

function buildPlannerGroup(): THREE.Group {
  const root = new THREE.Group();
  root.position.set(3.4, 0.75, -1.8);

  const brassMat = new THREE.MeshPhysicalMaterial({ color: 0xd4a45c, metalness: 0.92, roughness: 0.22, clearcoat: 0.35 });
  const tealMat = new THREE.MeshPhysicalMaterial({ color: 0x2c8c99, metalness: 0.72, roughness: 0.3, clearcoat: 0.4 });
  const iceMat = new THREE.MeshStandardMaterial({ color: 0x90d5dc, metalness: 0.55, roughness: 0.38 });

  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.055, 20, 96), brassMat);
  outerRing.name = 'spinY';
  const studGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.14, 12);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const stud = new THREE.Mesh(studGeo, iceMat);
    stud.position.set(Math.cos(a) * 3.4, Math.sin(a) * 3.4, 0);
    stud.rotation.z = a + Math.PI / 2;
    outerRing.add(stud);
  }
  root.add(outerRing);

  const middleRing = new THREE.Mesh(new THREE.TorusGeometry(2.72, 0.048, 18, 84), tealMat);
  middleRing.rotation.set(0.65, 0.35, 0);
  middleRing.name = 'spinX';
  root.add(middleRing);

  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(2.08, 0.036, 16, 72), iceMat);
  innerRing.rotation.x = Math.PI / 2 - 0.38;
  innerRing.name = 'spinRev';
  root.add(innerRing);

  const core = new THREE.Group();
  core.name = 'floatSpin';
  core.add(
    new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.15, 3),
      new THREE.MeshPhysicalMaterial({
        color: 0x0f4c5c,
        roughness: 0.28,
        metalness: 0.25,
        clearcoat: 0.8,
        emissive: 0x08333f,
        emissiveIntensity: 0.55,
      }),
    ),
  );
  core.add(
    new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.22, 2),
      new THREE.MeshBasicMaterial({ color: 0x7dd3d8, wireframe: true, transparent: true, opacity: 0.35 }),
    ),
  );
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 3.2, 12), brassMat);
  spire.rotation.z = 0.32;
  core.add(spire);
  root.add(core);

  // Curved study route ribbon with 5 beacons
  const routeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-4.2, -1.6, -1.0),
    new THREE.Vector3(-2.6, -0.3, 1.8),
    new THREE.Vector3(-0.3, 0.7, 2.75),
    new THREE.Vector3(2.2, 1.15, 1.2),
    new THREE.Vector3(3.8, 0.4, -1.3),
    new THREE.Vector3(2.2, -0.8, -2.9),
  ]);
  root.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(routeCurve, 72, 0.032, 10, false),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.65, emissive: 0xb45309, emissiveIntensity: 0.4 }),
    ),
  );
  const beaconCols = [0x10b981, 0x38bdf8, 0xf59e0b, 0xa7f3d0, 0xfbbf24];
  beaconCols.forEach((col, i) => {
    const b = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16, 1),
      new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.6 }),
    );
    b.position.copy(routeCurve.getPoint(i / (beaconCols.length - 1)));
    b.name = `beacon_${i}`;
    root.add(b);
  });

  const bookA = createBookGroup(2.1, 0.42, 1.48, 0x164e63, 0xd4a45c);
  bookA.position.set(-8.9, -2.8, -0.4);
  bookA.rotation.set(0.18, 0.62, -0.08);
  bookA.name = 'bobA';
  root.add(bookA);

  const bookB = createBookGroup(1.85, 0.36, 1.32, 0x1e3a5f, 0xe2b76b);
  bookB.position.set(-8.7, -2.38, -0.35);
  bookB.rotation.set(0.18, 0.38, -0.04);
  bookB.name = 'bobA2';
  root.add(bookB);

  return root;
}

function buildPredictGroup(): THREE.Group {
  const root = new THREE.Group();
  root.position.set(3.1, 0.2, -2.2);

  // Geometric exam priority crystal towers
  const pillarHeights = [1.2, 1.9, 2.8, 2.2, 1.5];
  const pillarColors = [0x38bdf8, 0x60a5fa, 0xf59e0b, 0x10b981, 0x818cf8];
  pillarHeights.forEach((h, i) => {
    const x = (i - 2) * 1.15;
    const z = Math.sin(i * 1.1) * 0.85;
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.36, h, 6),
      new THREE.MeshPhysicalMaterial({
        color: pillarColors[i],
        roughness: 0.24,
        metalness: 0.55,
        clearcoat: 0.6,
        emissive: pillarColors[i],
        emissiveIntensity: 0.28,
      }),
    );
    tower.position.set(x, h / 2 - 1.5, z);
    tower.name = `bob_${i}`;
    root.add(tower);

    const cap = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshStandardMaterial({ color: 0xfde68a, metalness: 0.85, roughness: 0.2 }),
    );
    cap.position.set(x, h - 1.05, z);
    cap.name = `beacon_${i}`;
    root.add(cap);
  });

  // Radar scanning rings
  const ringA = new THREE.Mesh(
    new THREE.TorusGeometry(3.6, 0.032, 16, 84),
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.8, roughness: 0.25 }),
  );
  ringA.rotation.x = Math.PI / 2 - 0.12;
  ringA.position.y = -1.4;
  ringA.name = 'spinY';
  root.add(ringA);

  const ringB = new THREE.Mesh(
    new THREE.TorusGeometry(2.5, 0.025, 14, 72),
    new THREE.MeshStandardMaterial({ color: 0x60a5fa, metalness: 0.7, roughness: 0.3 }),
  );
  ringB.rotation.x = Math.PI / 2 - 0.12;
  ringB.position.y = -1.4;
  ringB.name = 'spinRev';
  root.add(ringB);

  return root;
}

function buildRoomsGroup(): THREE.Group {
  const root = new THREE.Group();
  root.position.set(2.8, 0.35, -2.1);

  const hub = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.95, 1),
    new THREE.MeshPhysicalMaterial({
      color: 0x0f4c5c,
      roughness: 0.25,
      metalness: 0.45,
      clearcoat: 0.8,
      emissive: 0x155e75,
      emissiveIntensity: 0.5,
    }),
  );
  hub.name = 'floatSpin';
  root.add(hub);

  const brassOrbit = new THREE.Mesh(
    new THREE.TorusGeometry(2.85, 0.038, 16, 90),
    new THREE.MeshStandardMaterial({ color: 0xd4a45c, metalness: 0.88, roughness: 0.25 }),
  );
  brassOrbit.rotation.set(0.75, 0.3, 0);
  brassOrbit.name = 'spinY';
  root.add(brassOrbit);

  const tealOrbit = new THREE.Mesh(
    new THREE.TorusGeometry(3.65, 0.028, 14, 90),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.75, roughness: 0.3 }),
  );
  tealOrbit.rotation.set(-0.55, 0.65, 0.15);
  tealOrbit.name = 'spinX';
  root.add(tealOrbit);

  // Satellite member orbs positioned symmetrically around orbits
  const satColors = [0x38bdf8, 0x34d399, 0xfbbf24, 0xf472b6, 0x818cf8];
  for (let i = 0; i < satColors.length; i++) {
    const a = (i / satColors.length) * Math.PI * 2;
    const sat = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.28, 1),
      new THREE.MeshStandardMaterial({
        color: satColors[i],
        emissive: satColors[i],
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.4,
      }),
    );
    sat.position.set(Math.cos(a) * 2.85, Math.sin(a) * 2.85, 0);
    sat.name = `beacon_${i}`;
    brassOrbit.add(sat);
  }

  return root;
}

function buildWorkspaceGroup(): THREE.Group {
  const root = new THREE.Group();
  root.position.set(4.5, 1.2, -5.0);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(4.2, 0.03, 14, 84),
    new THREE.MeshStandardMaterial({ color: 0x4cc4d4, metalness: 0.7, roughness: 0.35 }),
  );
  ring.rotation.set(0.65, 0.25, 0);
  ring.name = 'spinY';
  root.add(ring);

  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.95, 1),
    new THREE.MeshBasicMaterial({ color: 0x7dd3d8, wireframe: true, transparent: true, opacity: 0.26 }),
  );
  core.name = 'floatSpin';
  root.add(core);

  return root;
}

export function AppScene3D({ theme = 'library', progressRatio = 0.25 }: { theme: SceneTheme; progressRatio?: number }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef<SceneTheme>(theme);
  const progressRef = useRef(progressRatio);
  themeRef.current = theme;
  progressRef.current = progressRatio;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const scene = new THREE.Scene();
    const initCfg = THEME_CONFIG[themeRef.current];
    scene.background = new THREE.Color(initCfg.bg);
    scene.fog = new THREE.FogExp2(initCfg.bg, initCfg.fogDensity);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(42, width / Math.max(1, height), 0.1, 80);
    camera.position.set(0, 1.6, 12.2);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xa5e2e8, 0x0f2d36, 0.95);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(initCfg.keyColor, 2.0);
    keyLight.position.set(7, 9, 8);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(initCfg.rimColor, 1.15);
    rimLight.position.set(-8, 4, -6);
    scene.add(rimLight);

    // Subtle compass floor halo
    const dialTex = createDialFloorTexture();
    dialTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const dialPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(12.5, 12.5),
      new THREE.MeshBasicMaterial({
        map: dialTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    dialPlane.rotation.x = -Math.PI / 2;
    dialPlane.position.set(3.0, -3.1, -2.0);
    scene.add(dialPlane);

    // Build all theme groups once inside the single WebGL context
    const libGroup = buildLibraryGroup();
    const workspaceGroup = buildWorkspaceGroup();
    const groups: Record<SceneTheme, THREE.Group> = {
      landing: libGroup,
      library: libGroup,
      recall: buildRecallGroup(),
      planner: buildPlannerGroup(),
      downloads: libGroup,
      mobile: workspaceGroup,
      predict: buildPredictGroup(),
      rooms: buildRoomsGroup(),
      workspace: workspaceGroup,
    };
    const uniqueGroups = Array.from(new Set(Object.values(groups)));
    uniqueGroups.forEach((g) => {
      g.visible = g === groups[themeRef.current];
      scene.add(g);
    });

    // Instanced drifting knowledge dust motes
    const moteCount = 84;
    const moteGeo = new THREE.OctahedronGeometry(0.055, 0);
    const moteMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62 });
    const motes = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
    const moteSeeds: Array<{ x: number; y: number; z: number; s: number; phase: number; speed: number }> = [];
    for (let i = 0; i < moteCount; i++) {
      const seed = {
        x: (Math.random() - 0.5) * 20,
        y: (Math.random() - 0.5) * 11,
        z: -1 - Math.random() * 10,
        s: 0.55 + Math.random() * 1.15,
        phase: Math.random() * Math.PI * 2,
        speed: 0.25 + Math.random() * 0.45,
      };
      moteSeeds.push(seed);
      _dummy.position.set(seed.x, seed.y, seed.z);
      _dummy.scale.setScalar(seed.s);
      _dummy.updateMatrix();
      motes.setMatrixAt(i, _dummy.matrix);
      _color.setHex(initCfg.motePalette[i % initCfg.motePalette.length]);
      motes.setColorAt(i, _color);
    }
    motes.instanceMatrix.needsUpdate = true;
    if (motes.instanceColor) motes.instanceColor.needsUpdate = true;
    motes.frustumCulled = false;
    motes.computeBoundingSphere();
    scene.add(motes);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let appliedTheme = themeRef.current;
    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;

    const handlePointerMove = (e: PointerEvent) => {
      targetX = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 1.4;
      targetY = -(e.clientY / Math.max(1, window.innerHeight) - 0.5) * 0.7;
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    };
    window.addEventListener('resize', handleResize);

    const clock = new THREE.Clock();
    let elapsed = 0;
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const targetBg = new THREE.Color(initCfg.bg);
    const targetKey = new THREE.Color(initCfg.keyColor);
    const targetRim = new THREE.Color(initCfg.rimColor);

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.08);
      elapsed += delta;

      const curTheme = themeRef.current;
      const cfg = THEME_CONFIG[curTheme];
      if (curTheme !== appliedTheme) {
        appliedTheme = curTheme;
        uniqueGroups.forEach((g) => {
          g.visible = g === groups[curTheme];
        });
        targetBg.setHex(cfg.bg);
        targetKey.setHex(cfg.keyColor);
        targetRim.setHex(cfg.rimColor);
        for (let i = 0; i < moteCount; i++) {
          _color.setHex(cfg.motePalette[i % cfg.motePalette.length]);
          motes.setColorAt(i, _color);
        }
        if (motes.instanceColor) motes.instanceColor.needsUpdate = true;
      }

      // Smooth palette interpolation
      if (scene.background instanceof THREE.Color) {
        scene.background.lerp(targetBg, 0.08);
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.lerp(targetBg, 0.08);
        scene.fog.density = THREE.MathUtils.damp(scene.fog.density, cfg.fogDensity, 3, delta);
      }
      keyLight.color.lerp(targetKey, 0.08);
      rimLight.color.lerp(targetRim, 0.08);

      // Camera parallax
      curX = THREE.MathUtils.damp(curX, targetX, 2.2, delta);
      curY = THREE.MathUtils.damp(curY, targetY, 2.2, delta);
      camera.position.x = curX;
      camera.position.y = 1.6 + curY;
      camera.lookAt(0.4, 0.2, -2.0);

      // Animate visible hero group
      const activeGroup = groups[curTheme];
      const speedBoost = 1 + progressRef.current * 0.4;
      activeGroup.traverse((obj) => {
        if (obj.name === 'spinY') obj.rotation.y = elapsed * 0.16 * speedBoost;
        else if (obj.name === 'spinX') obj.rotation.x = 0.55 + elapsed * 0.2 * speedBoost;
        else if (obj.name === 'spinRev') obj.rotation.y = -elapsed * 0.24 * speedBoost;
        else if (obj.name === 'floatSpin') {
          obj.rotation.y = elapsed * 0.22;
          obj.position.y = Math.sin(elapsed * 0.65) * 0.15;
        } else if (obj.name === 'floatSpinRev') {
          obj.rotation.y = -elapsed * 0.16;
          obj.rotation.x = elapsed * 0.12;
          obj.position.y = Math.sin(elapsed * 0.65) * 0.15;
        } else if (obj.name === 'bobA') {
          obj.position.y = -2.1 + Math.sin(elapsed * 0.5) * 0.1;
        } else if (obj.name === 'bobA2') {
          obj.position.y = -1.68 + Math.sin(elapsed * 0.5) * 0.1;
        } else if (obj.name === 'bobB') {
          obj.position.y = -2.2 + Math.sin(elapsed * 0.45 + 1.4) * 0.12;
        } else if (obj.name.startsWith('beacon_')) {
          const i = Number(obj.name.split('_')[1] || 0);
          obj.rotation.y = elapsed * 0.7 + i;
          obj.rotation.x = elapsed * 0.45 + i * 0.35;
        }
      });

      // Drift instanced dust motes
      for (let i = 0; i < moteCount; i++) {
        const s = moteSeeds[i];
        _dummy.position.set(
          s.x + Math.sin(elapsed * s.speed + s.phase) * 0.35,
          s.y + Math.cos(elapsed * s.speed * 0.8 + s.phase) * 0.35,
          s.z,
        );
        _dummy.rotation.set(elapsed * 0.35 + s.phase, elapsed * 0.25, 0);
        _dummy.scale.setScalar(s.s);
        _dummy.updateMatrix();
        motes.setMatrixAt(i, _dummy.matrix);
      }
      motes.instanceMatrix.needsUpdate = true;

      renderer.render(scene, camera);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      dialTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 z-0 pointer-events-none"
      aria-hidden="true"
    />
  );
}
