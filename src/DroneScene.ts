import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GamepadManager } from './GamepadManager';
import { SoundEngine } from './SoundEngine';
import {
  CameraMode,
  GameMode,
  GameScreen,
  GameSettings,
  HudTelemetry,
  ScorePopup,
} from './types';

interface BoxCollider {
  type: 'box';
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface CylinderCollider {
  type: 'cylinder';
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
}

type Collider = BoxCollider | CylinderCollider;

interface RingDef {
  pos: THREE.Vector3;
  yaw: number; // Facing direction in radians around Y
  radius: number;
  kind: 'purple' | 'cyan' | 'special' | 'finish';
}

interface RingObject {
  def: RingDef;
  group: THREE.Group;
  mainTorus: THREE.Mesh;
  innerRing: THREE.Mesh;
  beaconGroup: THREE.Group;
  material: THREE.MeshStandardMaterial;
  innerMaterial: THREE.MeshBasicMaterial;
  normal: THREE.Vector3;
  passed: boolean;
}

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

export interface DroneSceneCallbacks {
  onTelemetry: (telemetry: HudTelemetry) => void;
  onPauseRequest: () => void;
  onRaceFinished: (stats: {
    score: number;
    elapsedTime: number;
    maxCombo: number;
    ringsPassed: number;
  }) => void;
  onTimeout: (stats: {
    score: number;
    elapsedTime: number;
    maxCombo: number;
    ringsPassed: number;
  }) => void;
  onMenuNav?: (nav: ReturnType<GamepadManager['pollMenu']>) => void;
  onWebGLContextLost?: () => void;
}

// Pre-allocated math helpers outside the render loop (zero per-frame GC)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _camTargetPos = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

const INITIAL_ARCADE_TIME = 45;
const ARENA_MAX_RADIUS = 235;
const ARENA_MAX_ALTITUDE = 135;

/** Deterministic sunny alpine island terrain height function */
export function getTerrainHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  // Base island envelope sloping gently to underwater floor
  const islandMask = THREE.MathUtils.smoothstep(235 - dist, 0, 125);
  if (islandMask <= 0.001) return -4;

  // Flat launch plateau around (0, 0)
  const plateauFactor = Math.exp(-(x * x + z * z) / (28 * 28));

  // Central valley channel (running roughly East-West around z = -75) for the alpine bridge
  const valleyDist = Math.abs(z + 75);
  const valleyCut =
    Math.exp(-(valleyDist * valleyDist) / (24 * 24)) *
    Math.exp(-(x * x) / (58 * 58));

  // Rolling alpine meadows
  const rolling =
    Math.sin(x * 0.025) * Math.cos(z * 0.025) * 6.5 +
    Math.sin(x * 0.058 + 1.1) * Math.sin(z * 0.048 - 0.5) * 2.8;

  // Four dramatic perimeter alpine peaks (positioned away from the flight corridor center)
  const peakNW = 56 * Math.exp(-((x + 125) ** 2 + (z + 115) ** 2) / (56 * 56));
  const peakNE = 64 * Math.exp(-((x - 135) ** 2 + (z + 125) ** 2) / (60 * 60));
  const peakSE = 48 * Math.exp(-((x - 140) ** 2 + (z - 95) ** 2) / (55 * 55));
  const peakSW = 52 * Math.exp(-((x + 130) ** 2 + (z - 100) ** 2) / (58 * 58));
  const ridgeN = 34 * Math.exp(-((x + 5) ** 2 + (z + 165) ** 2) / (65 * 42));

  let h = (11 + rolling + peakNW + peakNE + peakSE + peakSW + ridgeN) * islandMask - 3.5;

  // Carve central bridge valley
  h -= valleyCut * 10.5;

  // Blend smoothly into flat launch plateau at y = 8.5
  h = THREE.MathUtils.lerp(h, 8.5, plateauFactor);

  return Math.max(-4, h);
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class DroneScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private isSoftwareGl: boolean;

  private sound: SoundEngine;
  private gamepad: GamepadManager;
  private callbacks: DroneSceneCallbacks;
  private settings: GameSettings;

  // Game state
  private screen: GameScreen = 'menu';
  private gameMode: GameMode = 'arcade';
  private cameraMode: CameraMode = 'thirdPerson';

  // Drone visual & kinematics
  private droneRoot = new THREE.Group();
  private droneVisual = new THREE.Group();
  private propellers: THREE.Group[] = [];
  private propBlurMeshes: THREE.Mesh[] = [];
  private boostCoreMat!: THREE.MeshStandardMaterial;
  private contactShadow!: THREE.Mesh;

  private dronePos = new THREE.Vector3(0, 14, 0);
  private prevDronePos = new THREE.Vector3(0, 14, 0);
  private droneVel = new THREE.Vector3();
  private droneYaw = 0; // 0 faces -Z
  private visualPitch = 0;
  private visualRoll = 0;
  private visualYawSlip = 0;

  // Camera state
  private camPos = new THREE.Vector3(0, 22, 16);
  private camLook = new THREE.Vector3(0, 14, -10);
  private currentFov = 75;
  private camBankRoll = 0;

  // Flight systems
  private boostEnergy = 100;
  private boostRechargeDelay = 0;
  private isBoosting = false;

  // Maneuver (360° Barrel Roll / Flip)
  private maneuverActive = false;
  private maneuverTimer = 0;
  private readonly maneuverDuration = 0.52;
  private maneuverDir: -1 | 1 = 1;
  private maneuverCooldownTimer = 0;
  private readonly maneuverCooldownDuration = 1.35;
  private maneuverBonusTimer = 0;

  // Race & Scoring
  private rings: RingObject[] = [];
  private activeRingIdx = 0;
  private score = 0;
  private combo = 1;
  private maxCombo = 1;
  private ringsPassed = 0;
  private timeLeft = INITIAL_ARCADE_TIME;
  private elapsedTime = 0;
  private collisionCooldown = 0;
  private collisionTick = 0;
  private popupSeq = 0;
  private lastPopup: ScorePopup | null = null;

  // World scenery & colliders
  private colliders: Collider[] = [];
  private clouds: THREE.Group[] = [];

  // Pooled InstancedMesh particles (Boost trail + Ring burst)
  private burstParticles: Particle[] = [];
  private burstMesh!: THREE.InstancedMesh;
  private trailParticles: Particle[] = [];
  private trailMesh!: THREE.InstancedMesh;
  private trailSpawnAccum = 0;

  // Input state (Keyboard + optional Pointer Lock mouse)
  private keys = new Set<string>();
  private mouseYawDelta = 0;
  private pointerLocked = false;
  private keyboardManeuverQueue: -1 | 0 | 1 = 0;
  private keyboardToggleCamQueue = false;

  // Loop & lifecycle
  private frameId = 0;
  private lastTimeMs = 0;
  private elapsedClock = 0;
  private hudEmitAccum = 0;
  private disposed = false;

  // Bound event listeners for clean teardown
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseMoveBound: (e: MouseEvent) => void;
  private onPointerLockChangeBound: () => void;
  private onCanvasClickBound: () => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;
  private onWindowBlurBound: () => void;

  constructor(
    container: HTMLElement,
    settings: GameSettings,
    sound: SoundEngine,
    gamepad: GamepadManager,
    callbacks: DroneSceneCallbacks
  ) {
    this.container = container;
    this.settings = { ...settings };
    this.cameraMode = settings.defaultCamera;
    this.currentFov = settings.fov;
    this.sound = sound;
    this.gamepad = gamepad;
    this.callbacks = callbacks;

    this.isSoftwareGl = detectSoftwareWebGL();

    // Renderer setup
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && settings.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Scene & Camera
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x88c8f7);
    this.scene.fog = new THREE.FogExp2(0xc7e8ff, 0.0021);

    const aspect =
      (container.clientWidth || window.innerWidth) /
      Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(settings.fov, aspect, 0.25, 1100);

    // Studio RoomEnvironment reflection map for metallic PBR parts
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Build entire procedural alpine world
    this.buildSkyAndLighting();
    this.buildTerrainAndWater();
    this.buildInstancedNature();
    this.buildObstaclesAndLandmarks();
    this.buildClouds();
    this.buildDrone();
    this.buildCircuitRings();
    this.buildParticlePools();

    // Position drone at launch plateau
    this.resetRunState('arcade');

    // Pre-warm shaders on real GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.onResizeBound = this.handleResize.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);
    this.onCanvasClickBound = this.handleCanvasClick.bind(this);
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.callbacks.onWebGLContextLost?.();
    };
    this.onContextRestoredBound = () => {
      this.handleResize();
    };
    this.onWindowBlurBound = () => {
      this.keys.clear();
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    window.addEventListener('blur', this.onWindowBlurBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    this.renderer.domElement.addEventListener('click', this.onCanvasClickBound);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.lastTimeMs = performance.now();
    this.tick();
  }

  // ==================== PUBLIC API ====================

  public applySettings(next: GameSettings): void {
    const prevShadows = this.settings.shadows;
    this.settings = { ...next };

    if (prevShadows !== next.shadows) {
      const enableShadows = !this.isSoftwareGl && next.shadows;
      this.renderer.shadowMap.enabled = enableShadows;
      this.sunLight.castShadow = enableShadows;
      this.renderer.shadowMap.needsUpdate = true;
    }

    this.sound.setVolumes(next.masterVolume, next.engineVolume, next.sfxVolume);
  }

  public setScreen(screen: GameScreen): void {
    this.screen = screen;
    if (screen !== 'playing') {
      this.keys.clear();
      this.releasePointerLock();
      this.sound.setFlightActive(false);
    } else {
      this.sound.unlock();
      this.sound.setFlightActive(true);
    }
  }

  public startRun(mode: GameMode): void {
    this.gameMode = mode;
    this.cameraMode = this.settings.defaultCamera;
    this.resetRunState(mode);
    this.screen = 'playing';
    this.sound.unlock();
    this.sound.setFlightActive(true);
    this.emitTelemetry();
  }

  public toggleCamera(): void {
    this.cameraMode = this.cameraMode === 'thirdPerson' ? 'fpv' : 'thirdPerson';
    this.droneVisual.visible = this.cameraMode === 'thirdPerson';
    this.sound.playCameraSwitch();
    this.emitTelemetry();
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  }

  private resetRunState(mode: GameMode): void {
    this.gameMode = mode;
    const startGround = getTerrainHeight(0, 0);
    this.dronePos.set(0, startGround + 5.5, 6);
    this.prevDronePos.copy(this.dronePos);
    this.droneVel.set(0, 0, 0);
    this.droneYaw = 0; // Facing -Z directly toward Ring 1
    this.visualPitch = 0;
    this.visualRoll = 0;
    this.visualYawSlip = 0;

    this.boostEnergy = 100;
    this.boostRechargeDelay = 0;
    this.isBoosting = false;

    this.maneuverActive = false;
    this.maneuverTimer = 0;
    this.maneuverCooldownTimer = 0;
    this.maneuverBonusTimer = 0;

    this.activeRingIdx = 0;
    this.score = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.ringsPassed = 0;
    this.timeLeft = INITIAL_ARCADE_TIME;
    this.elapsedTime = 0;
    this.collisionCooldown = 0;
    this.lastPopup = null;

    this.droneVisual.visible = this.cameraMode === 'thirdPerson';
    this.camPos.set(0, startGround + 8.5, 14.5);
    this.camLook.set(0, startGround + 5.5, -14);
    this.currentFov = this.settings.fov;

    // Reset all rings
    this.rings.forEach((ring, idx) => {
      ring.passed = false;
      this.styleRingVisual(ring, idx);
    });

    // Clear particles
    this.burstParticles.forEach((p) => (p.active = false));
    this.trailParticles.forEach((p) => (p.active = false));
    this.syncDroneTransform();
  }

  // ==================== WORLD BUILDING ====================

  private buildSkyAndLighting(): void {
    // Sunny Alpine gradient sky dome
    const skyGeo = new THREE.SphereGeometry(920, 24, 16);
    const posAttr = skyGeo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);

    const zenith = new THREE.Color('#1a6ee8');
    const midSky = new THREE.Color('#5cb8ff');
    const horizon = new THREE.Color('#dff3ff');
    const belowHorizon = new THREE.Color('#77c4e8');

    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      const t = y / 920; // -1..1
      if (t >= 0) {
        if (t < 0.28) {
          _color.copy(horizon).lerp(midSky, t / 0.28);
        } else {
          _color.copy(midSky).lerp(zenith, Math.min(1, (t - 0.28) / 0.62));
        }
      } else {
        _color.copy(horizon).lerp(belowHorizon, Math.min(1, -t * 3));
      }
      colors[i * 3] = _color.r;
      colors[i * 3 + 1] = _color.g;
      colors[i * 3 + 2] = _color.b;
    }

    skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const skyMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(skyMesh);

    // Subtle glowing alpine sun disc
    const sunDisc = new THREE.Mesh(
      new THREE.IcosahedronGeometry(26, 1),
      new THREE.MeshBasicMaterial({ color: 0xfff8d6, fog: false })
    );
    sunDisc.position.set(380, 420, 260);
    this.scene.add(sunDisc);

    // Warm/Cool Outdoor 3-Point Rig
    const hemiLight = new THREE.HemisphereLight(0x95d5ff, 0x4b7d45, 0.95);
    hemiLight.position.set(0, 120, 0);
    this.scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4d9, 2.15);
    this.sunLight.position.set(130, 200, 100);
    this.sunLight.castShadow = !this.isSoftwareGl && this.settings.shadows;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 520;
    const d = 105;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle cool rim backlight
    const rimLight = new THREE.DirectionalLight(0xbae2ff, 0.45);
    rimLight.position.set(-140, 85, -130);
    this.scene.add(rimLight);
  }

  private buildTerrainAndWater(): void {
    // Faceted low-poly alpine island terrain
    const size = 520;
    const segs = 82;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      // Slight deterministic jitter on X/Z for organic low-poly facets
      const h = getTerrainHeight(x, z);
      pos.setY(i, h);
    }

    // Convert to non-indexed so every triangle gets crisp low-poly faceted color & normals
    const nonIndexed = geo.toNonIndexed();
    geo.dispose();
    nonIndexed.computeVertexNormals();

    const triPos = nonIndexed.attributes.position;
    const triNorm = nonIndexed.attributes.normal;
    const vertColors = new Float32Array(triPos.count * 3);

    const cSand = new THREE.Color('#e6d4a2');
    const cGrassLight = new THREE.Color('#57b847');
    const cGrassDeep = new THREE.Color('#3b8c3f');
    const cRock = new THREE.Color('#77838f');
    const cRockDark = new THREE.Color('#5c6773');
    const cSnow = new THREE.Color('#f4f9ff');

    for (let i = 0; i < triPos.count; i += 3) {
      const avgY =
        (triPos.getY(i) + triPos.getY(i + 1) + triPos.getY(i + 2)) / 3;
      const avgX =
        (triPos.getX(i) + triPos.getX(i + 1) + triPos.getX(i + 2)) / 3;
      const avgZ =
        (triPos.getZ(i) + triPos.getZ(i + 1) + triPos.getZ(i + 2)) / 3;
      const ny = triNorm.getY(i);

      // Subtle deterministic per-face shade variance
      const hash = Math.sin(avgX * 12.9898 + avgZ * 78.233) * 43758.5453;
      const jitter = (hash - Math.floor(hash) - 0.5) * 0.06;

      if (avgY < 1.3) {
        _color.copy(cSand);
      } else if (avgY >= 41) {
        _color.copy(ny < 0.62 ? cRock : cSnow);
      } else if (avgY >= 24 || ny < 0.72) {
        _color.copy(cRock).lerp(cRockDark, Math.max(0, 0.78 - ny));
      } else {
        const grassT = THREE.MathUtils.clamp((avgY - 2) / 20, 0, 1);
        _color.copy(cGrassLight).lerp(cGrassDeep, grassT);
      }

      _color.offsetHSL(0, 0, jitter);

      for (let k = 0; k < 3; k++) {
        vertColors[(i + k) * 3] = _color.r;
        vertColors[(i + k) * 3 + 1] = _color.g;
        vertColors[(i + k) * 3 + 2] = _color.b;
      }
    }

    nonIndexed.setAttribute('color', new THREE.BufferAttribute(vertColors, 3));

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.88,
      metalness: 0.02,
    });
    const terrainMesh = new THREE.Mesh(nonIndexed, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = true;
    this.scene.add(terrainMesh);

    // Expansive turquoise alpine water extending naturally into horizon fog
    const waterGeo = new THREE.PlaneGeometry(1850, 1850, 44, 44);
    waterGeo.rotateX(-Math.PI / 2);
    const wPos = waterGeo.attributes.position;
    for (let i = 0; i < wPos.count; i++) {
      const wx = wPos.getX(i);
      const wz = wPos.getZ(i);
      const wave = Math.sin(wx * 0.04) * Math.cos(wz * 0.04) * 0.28;
      wPos.setY(i, wave);
    }
    waterGeo.computeVertexNormals();

    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x26a6d1,
      flatShading: true,
      roughness: 0.22,
      metalness: 0.14,
      transparent: true,
      opacity: 0.92,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = 0.0;
    waterMesh.receiveShadow = true;
    this.scene.add(waterMesh);
  }

  private buildInstancedNature(): void {
    // Collect safe ground spots for alpine pine trees and faceted rocks
    const treeSpots: Array<{ x: number; y: number; z: number; s: number; rot: number }> = [];
    const rockSpots: Array<{ x: number; y: number; z: number; s: number; rot: number }> = [];

    // Deterministic pseudo-random generator
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const isClearZone = (x: number, z: number): boolean => {
      // Keep launch pad clear
      if (Math.hypot(x, z) < 22) return false;
      // Keep bridge valley corridor clear
      if (Math.abs(x) < 42 && Math.abs(z + 75) < 22) return false;
      // Keep tunnel zones clear
      if (Math.hypot(x + 42, z + 122) < 26) return false;
      if (Math.hypot(x - 95, z + 24) < 26) return false;
      // Keep slalom corridor clear
      if (x > 10 && x < 95 && z > 35 && z < 98) return false;
      return true;
    };

    for (let i = 0; i < 420 && treeSpots.length < 135; i++) {
      const angle = rand() * Math.PI * 2;
      const r = 24 + rand() * 165;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (!isClearZone(x, z)) continue;

      const y = getTerrainHeight(x, z);
      if (y > 2.6 && y < 25) {
        treeSpots.push({ x, y, z, s: 0.85 + rand() * 0.45, rot: rand() * Math.PI * 2 });
      }
    }

    for (let i = 0; i < 200 && rockSpots.length < 75; i++) {
      const angle = rand() * Math.PI * 2;
      const r = 28 + rand() * 175;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (!isClearZone(x, z)) continue;

      const y = getTerrainHeight(x, z);
      if (y > 1.2 && y < 38) {
        rockSpots.push({ x, y, z, s: 0.7 + rand() * 1.4, rot: rand() * Math.PI * 2 });
      }
    }

    // 3-part low-poly alpine pine trees via 3 coordinated InstancedMeshes (trunk + lower canopy + upper canopy)
    const count = treeSpots.length;
    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.5, 2.8, 6);
    trunkGeo.translate(0, 1.4, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x6b472d,
      flatShading: true,
      roughness: 0.92,
    });

    const canopyLowerGeo = new THREE.ConeGeometry(2.6, 5.2, 7);
    canopyLowerGeo.translate(0, 4.5, 0);
    const canopyUpperGeo = new THREE.ConeGeometry(1.9, 4.4, 7);
    canopyUpperGeo.translate(0, 7.2, 0);

    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      flatShading: true,
      roughness: 0.78,
    });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const lowerCanopies = new THREE.InstancedMesh(canopyLowerGeo, canopyMat, count);
    const upperCanopies = new THREE.InstancedMesh(canopyUpperGeo, canopyMat, count);

    trunks.castShadow = true;
    trunks.receiveShadow = true;
    lowerCanopies.castShadow = true;
    lowerCanopies.receiveShadow = true;
    upperCanopies.castShadow = true;

    const pineA = new THREE.Color('#276e3b');
    const pineB = new THREE.Color('#3c8c4a');

    treeSpots.forEach((t, i) => {
      _dummy.position.set(t.x, t.y - 0.15, t.z);
      _dummy.rotation.set(0, t.rot, 0);
      _dummy.scale.setScalar(t.s);
      _dummy.updateMatrix();
      trunks.setMatrixAt(i, _dummy.matrix);
      lowerCanopies.setMatrixAt(i, _dummy.matrix);
      upperCanopies.setMatrixAt(i, _dummy.matrix);

      _color.copy(pineA).lerp(pineB, (i * 37 % 100) / 100);
      lowerCanopies.setColorAt(i, _color);
      _color.offsetHSL(0, 0.03, 0.05);
      upperCanopies.setColorAt(i, _color);
    });

    trunks.instanceMatrix.needsUpdate = true;
    lowerCanopies.instanceMatrix.needsUpdate = true;
    upperCanopies.instanceMatrix.needsUpdate = true;
    if (lowerCanopies.instanceColor) lowerCanopies.instanceColor.needsUpdate = true;
    if (upperCanopies.instanceColor) upperCanopies.instanceColor.needsUpdate = true;
    trunks.computeBoundingSphere();
    lowerCanopies.computeBoundingSphere();
    upperCanopies.computeBoundingSphere();

    this.scene.add(trunks, lowerCanopies, upperCanopies);

    // Instanced faceted alpine boulders
    const rockGeo = new THREE.DodecahedronGeometry(1.6, 0);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      flatShading: true,
      roughness: 0.85,
      metalness: 0.05,
    });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockSpots.length);
    rocks.castShadow = true;
    rocks.receiveShadow = true;

    const rockBase = new THREE.Color('#7f8a94');
    rockSpots.forEach((r, i) => {
      _dummy.position.set(r.x, r.y + r.s * 0.45, r.z);
      _dummy.rotation.set(r.rot * 0.3, r.rot, r.rot * 0.2);
      _dummy.scale.set(r.s * 1.2, r.s * 0.78, r.s);
      _dummy.updateMatrix();
      rocks.setMatrixAt(i, _dummy.matrix);

      _color.copy(rockBase).offsetHSL(0, 0, ((i % 7) - 3) * 0.025);
      rocks.setColorAt(i, _color);
    });
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    rocks.computeBoundingSphere();
    this.scene.add(rocks);
  }

  private buildObstaclesAndLandmarks(): void {
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x8a95a2,
      flatShading: true,
      roughness: 0.85,
      metalness: 0.08,
    });
    const timberMat = new THREE.MeshStandardMaterial({
      color: 0x9b643c,
      flatShading: true,
      roughness: 0.82,
      metalness: 0.04,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4454,
      flatShading: true,
      roughness: 0.38,
      metalness: 0.65,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0xd96b38,
      flatShading: true,
      roughness: 0.68,
      metalness: 0.08,
    });
    const accentAmberMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.35,
      flatShading: true,
      roughness: 0.3,
    });
    const accentPurpleMat = new THREE.MeshStandardMaterial({
      color: 0xa855f7,
      emissive: 0xa855f7,
      emissiveIntensity: 0.35,
      flatShading: true,
      roughness: 0.3,
    });

    // 1. Launch Helipad at (0, terrainY, 6)
    const padY = getTerrainHeight(0, 6);
    const padGroup = new THREE.Group();
    padGroup.position.set(0, padY, 6);

    const padBase = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 9.5, 0.8, 8),
      steelMat
    );
    padBase.position.y = 0.4;
    padBase.receiveShadow = true;
    padBase.castShadow = true;
    padGroup.add(padBase);

    const padRing = new THREE.Mesh(
      new THREE.TorusGeometry(6.2, 0.16, 6, 8),
      accentPurpleMat
    );
    padRing.rotation.x = Math.PI / 2;
    padRing.position.y = 0.84;
    padGroup.add(padRing);

    // 4 Corner beacon posts
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.25, 1.4, 6),
        steelMat
      );
      post.position.set(Math.cos(a) * 7.6, 1.1, Math.sin(a) * 7.6);
      padGroup.add(post);

      const cap = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.32, 0),
        accentAmberMat
      );
      cap.position.set(Math.cos(a) * 7.6, 1.95, Math.sin(a) * 7.6);
      padGroup.add(cap);
    }
    this.scene.add(padGroup);

    // 2. Alpine Suspension Bridge across the central valley at (0, ~21, -75)
    // Spans X from -36 to +36 at Z = -75, deck at Y = 22.5, leaving a clean fly-under gap!
    const bridgeGroup = new THREE.Group();
    const bridgeZ = -75;
    const deckY = 22.5;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(72, 1.8, 9.5), timberMat);
    deck.position.set(0, deckY, bridgeZ);
    deck.castShadow = true;
    deck.receiveShadow = true;
    bridgeGroup.add(deck);
    this.addBoxCollider(-36, 36, deckY - 0.9, deckY + 0.9, bridgeZ - 4.8, bridgeZ + 4.8);

    // Bridge side rails
    [-4.4, 4.4].forEach((dz) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(72, 1.1, 0.5), steelMat);
      rail.position.set(0, deckY + 1.4, bridgeZ + dz);
      rail.castShadow = true;
      bridgeGroup.add(rail);
    });

    // Twin bridge pylons at x = -22 and x = +22
    [-22, 22].forEach((px) => {
      const gY = getTerrainHeight(px, bridgeZ);
      const pylonTop = deckY + 18;
      const pylonH = pylonTop - (gY - 3);
      const pylonCenterY = (gY - 3 + pylonTop) / 2;

      [-4.6, 4.6].forEach((dz) => {
        const leg = new THREE.Mesh(
          new THREE.BoxGeometry(2.4, pylonH, 2.2),
          stoneMat
        );
        leg.position.set(px, pylonCenterY, bridgeZ + dz);
        leg.castShadow = true;
        leg.receiveShadow = true;
        bridgeGroup.add(leg);
        this.addBoxCollider(
          px - 1.3,
          px + 1.3,
          gY - 3,
          pylonTop,
          bridgeZ + dz - 1.2,
          bridgeZ + dz + 1.2
        );
      });

      // Crossbar between twin legs high above deck
      const cross = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 11.4), steelMat);
      cross.position.set(px, pylonTop - 1.2, bridgeZ);
      cross.castShadow = true;
      bridgeGroup.add(cross);
      this.addBoxCollider(
        px - 1.3,
        px + 1.3,
        pylonTop - 2.3,
        pylonTop,
        bridgeZ - 5.7,
        bridgeZ + 5.7
      );

      // Decorative diagonal suspension cables
      const cableGeo = new THREE.CylinderGeometry(0.16, 0.16, 26, 5);
      [-4.4, 4.4].forEach((dz) => {
        const cableL = new THREE.Mesh(cableGeo, steelMat);
        cableL.position.set(px - 10, deckY + 9, bridgeZ + dz);
        cableL.rotation.z = -0.68;
        bridgeGroup.add(cableL);

        const cableR = new THREE.Mesh(cableGeo, steelMat);
        cableR.position.set(px + 10, deckY + 9, bridgeZ + dz);
        cableR.rotation.z = 0.68;
        bridgeGroup.add(cableR);
      });
    });
    this.scene.add(bridgeGroup);

    // 3. Observation Towers (Composite 5-part structures)
    const buildTower = (x: number, z: number, height: number) => {
      const gY = getTerrainHeight(x, z);
      const group = new THREE.Group();
      group.position.set(x, gY - 2, z);

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 5.4, 7, 8),
        stoneMat
      );
      base.position.y = 3.5;
      base.castShadow = true;
      base.receiveShadow = true;
      group.add(base);

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(2.4, 3.6, height, 8),
        timberMat
      );
      shaft.position.y = 7 + height / 2;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      const deckFloor = new THREE.Mesh(
        new THREE.CylinderGeometry(5.2, 4.0, 2.2, 8),
        steelMat
      );
      deckFloor.position.y = 7 + height + 1.1;
      deckFloor.castShadow = true;
      group.add(deckFloor);

      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(5.8, 5.2, 8),
        roofMat
      );
      roof.position.y = 7 + height + 4.8;
      roof.castShadow = true;
      group.add(roof);

      const antenna = new THREE.Mesh(
        new THREE.CylinderGeometry(0.15, 0.25, 6.5, 6),
        steelMat
      );
      antenna.position.y = 7 + height + 9.5;
      group.add(antenna);

      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.65, 0),
        accentAmberMat
      );
      beacon.position.y = 7 + height + 12.8;
      group.add(beacon);

      this.scene.add(group);
      this.colliders.push({
        type: 'cylinder',
        x,
        z,
        radius: 4.6,
        minY: gY - 2,
        maxY: gY + height + 12,
      });
    };

    buildTower(-64, -46, 30);
    buildTower(72, -96, 34);
    buildTower(-72, 62, 26);

    // 4. Geometric Fly-Through Tunnels (Hollow 4-wall AABB colliders so drone flies inside!)
    const buildTunnel = (
      cx: number,
      cy: number,
      cz: number,
      length: number,
      innerRadius: number,
      axis: 'x' | 'z',
      accentMat: THREE.Material
    ) => {
      const group = new THREE.Group();
      group.position.set(cx, cy, cz);

      const wallThick = 2.0;
      const span = innerRadius * 2 + wallThick * 2;
      const outerH = innerRadius * 2 + wallThick * 2;

      // 4 segmented ribs along tunnel length for striking low-poly architecture
      const ribCount = 5;
      for (let i = 0; i < ribCount; i++) {
        const offset = ((i / (ribCount - 1)) - 0.5) * (length - 2.4);
        const rib = new THREE.Mesh(
          new THREE.TorusGeometry(innerRadius + 1.1, 0.9, 6, 8),
          i === 0 || i === ribCount - 1 ? accentMat : steelMat
        );
        if (axis === 'x') {
          rib.rotation.y = Math.PI / 2;
          rib.position.x = offset;
        } else {
          rib.position.z = offset;
        }
        rib.castShadow = true;
        rib.receiveShadow = true;
        group.add(rib);
      }

      // 4 Longitudinal beams forming the hollow tunnel shell
      const beamSpecs = [
        { dy: innerRadius + wallThick * 0.5, dSide: 0, w: span, h: wallThick }, // ceiling
        { dy: -(innerRadius + wallThick * 0.5), dSide: 0, w: span, h: wallThick }, // floor
        { dy: 0, dSide: innerRadius + wallThick * 0.5, w: wallThick, h: outerH }, // side +
        { dy: 0, dSide: -(innerRadius + wallThick * 0.5), w: wallThick, h: outerH }, // side -
      ];

      beamSpecs.forEach((b) => {
        const geo =
          axis === 'x'
            ? new THREE.BoxGeometry(length, b.h, b.w)
            : new THREE.BoxGeometry(b.w, b.h, length);
        const mesh = new THREE.Mesh(geo, stoneMat);
        if (axis === 'x') {
          mesh.position.set(0, b.dy, b.dSide);
          this.addBoxCollider(
            cx - length / 2,
            cx + length / 2,
            cy + b.dy - b.h / 2,
            cy + b.dy + b.h / 2,
            cz + b.dSide - b.w / 2,
            cz + b.dSide + b.w / 2
          );
        } else {
          mesh.position.set(b.dSide, b.dy, 0);
          this.addBoxCollider(
            cx + b.dSide - b.w / 2,
            cx + b.dSide + b.w / 2,
            cy + b.dy - b.h / 2,
            cy + b.dy + b.h / 2,
            cz - length / 2,
            cz + length / 2
          );
        }
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      });

      // Ground support stilts under the tunnel
      const gY = getTerrainHeight(cx, cz);
      const stiltH = Math.max(4, cy - innerRadius - wallThick - (gY - 4));
      [-length * 0.35, length * 0.35].forEach((off) => {
        const stilt = new THREE.Mesh(
          new THREE.CylinderGeometry(1.6, 2.2, stiltH, 6),
          stoneMat
        );
        if (axis === 'x') {
          stilt.position.set(off, -innerRadius - wallThick - stiltH / 2, 0);
        } else {
          stilt.position.set(0, -innerRadius - wallThick - stiltH / 2, off);
        }
        stilt.castShadow = true;
        group.add(stilt);
      });

      this.scene.add(group);
    };

    // Tunnel 1: Northern Ridge Tunnel aligned along X axis
    buildTunnel(10, 34, -124, 34, 8.2, 'x', accentPurpleMat);
    // Tunnel 2: Eastern Canyon Tunnel aligned along Z axis
    buildTunnel(94, 28, -22, 34, 8.2, 'z', accentAmberMat);

    // 5. Slalom Pillars along the South-East corridor
    const slalomCoords: Array<[number, number, number]> = [
      [82, 42, 34],
      [64, 58, 38],
      [46, 70, 34],
      [26, 78, 40],
      [8, 64, 32],
      [-26, 52, 36],
    ];

    slalomCoords.forEach(([px, pz, h], idx) => {
      const gY = getTerrainHeight(px, pz);
      const pillarGroup = new THREE.Group();
      pillarGroup.position.set(px, gY - 2, pz);

      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(2.1, 3.0, h, 6),
        stoneMat
      );
      col.position.y = h / 2;
      col.castShadow = true;
      col.receiveShadow = true;
      pillarGroup.add(col);

      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(2.45, 2.45, 2.2, 6),
        idx % 2 === 0 ? accentAmberMat : accentPurpleMat
      );
      band.position.y = h * 0.72;
      pillarGroup.add(band);

      const crown = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.7, 0),
        steelMat
      );
      crown.position.y = h + 1.4;
      crown.castShadow = true;
      pillarGroup.add(crown);

      this.scene.add(pillarGroup);
      this.colliders.push({
        type: 'cylinder',
        x: px,
        z: pz,
        radius: 2.8,
        minY: gY - 2,
        maxY: gY + h + 1.5,
      });
    });

    // 6. Western Stone Archway at (-86, ground, 22) aligned along Z
    const archX = -86;
    const archZ = 22;
    const archG = getTerrainHeight(archX, archZ);
    const archGroup = new THREE.Group();
    archGroup.position.set(archX, archG - 2, archZ);

    [-12, 12].forEach((dx) => {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(5, 34, 6), stoneMat);
      pier.position.set(dx, 17, 0);
      pier.castShadow = true;
      pier.receiveShadow = true;
      archGroup.add(pier);
      this.addBoxCollider(
        archX + dx - 2.6,
        archX + dx + 2.6,
        archG - 2,
        archG + 32,
        archZ - 3.1,
        archZ + 3.1
      );
    });

    const lintel = new THREE.Mesh(new THREE.BoxGeometry(31, 5.5, 7), stoneMat);
    lintel.position.set(0, 35, 0);
    lintel.castShadow = true;
    lintel.receiveShadow = true;
    archGroup.add(lintel);
    this.addBoxCollider(
      archX - 15.5,
      archX + 15.5,
      archG + 30.2,
      archG + 36,
      archZ - 3.6,
      archZ + 3.6
    );
    this.scene.add(archGroup);
  }

  private addBoxCollider(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ): void {
    this.colliders.push({ type: 'box', minX, maxX, minY, maxY, minZ, maxZ });
  }

  private buildClouds(): void {
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      flatShading: true,
      roughness: 0.92,
      metalness: 0.0,
    });
    const puffGeo = new THREE.DodecahedronGeometry(6.5, 0);

    let seed = 4242;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 24; i++) {
      const cloud = new THREE.Group();
      const puffs = 3 + Math.floor(rand() * 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(puffGeo, cloudMat);
        m.position.set(
          (p - (puffs - 1) / 2) * 7.5 + (rand() - 0.5) * 2.5,
          (rand() - 0.5) * 2.4,
          (rand() - 0.5) * 4.5
        );
        const s = 0.75 + rand() * 0.65;
        m.scale.set(s * 1.35, s * 0.72, s);
        cloud.add(m);
      }
      cloud.position.set(
        (rand() - 0.5) * 620,
        92 + rand() * 58,
        (rand() - 0.5) * 620
      );
      cloud.userData.speed = 1.4 + rand() * 2.2;
      this.clouds.push(cloud);
      this.scene.add(cloud);
    }
  }

  private buildDrone(): void {
    // Composite multi-part Low Poly Quadcopter (facing -Z)
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x1e222b,
      flatShading: true,
      roughness: 0.42,
      metalness: 0.45,
    });
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xe4e7ee,
      flatShading: true,
      roughness: 0.32,
      metalness: 0.25,
    });
    const purpleAccentMat = new THREE.MeshStandardMaterial({
      color: 0xa855f7,
      flatShading: true,
      roughness: 0.28,
      metalness: 0.35,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      flatShading: true,
      roughness: 0.22,
      metalness: 0.85,
    });
    const frontLedMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x22c55e,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    const rearLedMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xef4444,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    this.boostCoreMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.6,
      flatShading: true,
      roughness: 0.2,
    });

    // 1. Central lower chassis plate (beveled octagon)
    const chassis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.5, 0.26, 8),
      carbonMat
    );
    chassis.scale.set(0.95, 1, 1.38);
    chassis.castShadow = true;
    this.droneVisual.add(chassis);

    // 2. Aerodynamic upper canopy shell + purple racing crest
    const canopy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.56, 0.24, 6),
      shellMat
    );
    canopy.position.set(0, 0.22, 0.04);
    canopy.scale.set(0.9, 1, 1.42);
    canopy.castShadow = true;
    this.droneVisual.add(canopy);

    const crest = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.12, 0.92),
      purpleAccentMat
    );
    crest.position.set(0, 0.35, 0.06);
    this.droneVisual.add(crest);

    // 3. Front FPV camera pod & lens
    const camPod = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.24, 0.34),
      carbonMat
    );
    camPod.position.set(0, 0.04, -0.78);
    this.droneVisual.add(camPod);

    const camLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.14, 8),
      metalMat
    );
    camLens.rotation.x = Math.PI / 2;
    camLens.position.set(0, 0.04, -0.94);
    this.droneVisual.add(camLens);

    // 4. Rear boost thruster core
    const thruster = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.38, 6),
      this.boostCoreMat
    );
    thruster.rotation.x = Math.PI / 2;
    thruster.position.set(0, 0.02, 0.92);
    this.droneVisual.add(thruster);

    // 5. Landing skids
    [-0.42, 0.42].forEach((sx) => {
      const skid = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.08, 1.15),
        carbonMat
      );
      skid.position.set(sx, -0.34, 0);
      this.droneVisual.add(skid);

      [-0.32, 0.32].forEach((sz) => {
        const strut = new THREE.Mesh(
          new THREE.BoxGeometry(0.06, 0.26, 0.08),
          carbonMat
        );
        strut.position.set(sx * 0.85, -0.2, sz);
        strut.rotation.z = sx > 0 ? -0.28 : 0.28;
        this.droneVisual.add(strut);
      });
    });

    // 6. Four X-arms, motor housings, orientation LEDs, and spinning propellers
    const armConfigs = [
      { x: -0.95, z: -0.88, front: true, dir: 1 },
      { x: 0.95, z: -0.88, front: true, dir: -1 },
      { x: -0.95, z: 0.88, front: false, dir: -1 },
      { x: 0.95, z: 0.88, front: false, dir: 1 },
    ];

    const propBladeGeo = new THREE.BoxGeometry(1.02, 0.03, 0.13);
    const propBladeMat = new THREE.MeshStandardMaterial({
      color: 0x111318,
      flatShading: true,
      roughness: 0.35,
      metalness: 0.3,
    });
    const blurDiscGeo = new THREE.CylinderGeometry(0.54, 0.54, 0.015, 12);

    armConfigs.forEach((cfg) => {
      const len = Math.hypot(cfg.x, cfg.z);
      const angle = Math.atan2(cfg.x, cfg.z);

      // Arm strut
      const arm = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.11, len),
        carbonMat
      );
      arm.position.set(cfg.x * 0.5, 0.02, cfg.z * 0.5);
      arm.rotation.y = angle;
      arm.castShadow = true;
      this.droneVisual.add(arm);

      // Motor housing
      const motor = new THREE.Mesh(
        new THREE.CylinderGeometry(0.2, 0.22, 0.24, 8),
        metalMat
      );
      motor.position.set(cfg.x, 0.1, cfg.z);
      motor.castShadow = true;
      this.droneVisual.add(motor);

      // Rotor guard ring
      const guard = new THREE.Mesh(
        new THREE.TorusGeometry(0.6, 0.04, 5, 12),
        cfg.front ? purpleAccentMat : carbonMat
      );
      guard.rotation.x = Math.PI / 2;
      guard.position.set(cfg.x, 0.15, cfg.z);
      this.droneVisual.add(guard);

      // Orientation LED under each motor (Green front, Red/Amber rear)
      const led = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.11, 0),
        cfg.front ? frontLedMat : rearLedMat
      );
      led.position.set(cfg.x, -0.05, cfg.z);
      this.droneVisual.add(led);

      // Spinning propeller assembly
      const propGroup = new THREE.Group();
      propGroup.position.set(cfg.x, 0.25, cfg.z);
      propGroup.userData.spinDir = cfg.dir;

      const hub = new THREE.Mesh(
        new THREE.ConeGeometry(0.08, 0.12, 6),
        metalMat
      );
      hub.position.y = 0.04;
      propGroup.add(hub);

      const blade1 = new THREE.Mesh(propBladeGeo, propBladeMat);
      propGroup.add(blade1);

      const blade2 = new THREE.Mesh(propBladeGeo, propBladeMat);
      blade2.rotation.y = Math.PI / 2;
      propGroup.add(blade2);

      // Translucent spinning rotor blur disc
      const blurMat = new THREE.MeshBasicMaterial({
        color: cfg.front ? 0xa855f7 : 0xf59e0b,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const blurDisc = new THREE.Mesh(blurDiscGeo, blurMat);
      propGroup.add(blurDisc);
      this.propBlurMeshes.push(blurDisc);

      this.propellers.push(propGroup);
      this.droneVisual.add(propGroup);
    });

    this.droneRoot.add(this.droneVisual);
    this.scene.add(this.droneRoot);

    // Procedural radial ground contact shadow beneath the drone
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 64, 64);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const contactMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    });
    this.contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), contactMat);
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.contactShadow);
  }

  private buildCircuitRings(): void {
    // 18 Hand-crafted Alpine Circuit Rings winding under the bridge, through both tunnels,
    // around observation towers, weaving slalom pillars, through the western arch, and finishing over the launch pad!
    const defs: RingDef[] = [
      // 1-2: Straight sprint off the launch pad toward the alpine bridge
      { pos: new THREE.Vector3(0, 17, -24), yaw: 0, radius: 5.2, kind: 'purple' },
      { pos: new THREE.Vector3(0, 15, -52), yaw: 0, radius: 5.0, kind: 'cyan' },
      // 3: SPECIAL — Dive right under the central alpine bridge!
      { pos: new THREE.Vector3(0, 14.5, -75), yaw: 0, radius: 4.8, kind: 'special' },
      // 4: Climb & sweep left toward the Northern Ridge Tunnel
      { pos: new THREE.Vector3(-24, 24, -104), yaw: -0.65, radius: 5.2, kind: 'purple' },
      // 5: Line up into Tunnel 1 (aligned along +X at z = -124, y = 34)
      { pos: new THREE.Vector3(-18, 34, -124), yaw: -Math.PI / 2, radius: 5.0, kind: 'cyan' },
      // 6: SPECIAL — Inside the Northern Ridge Tunnel!
      { pos: new THREE.Vector3(10, 34, -124), yaw: -Math.PI / 2, radius: 4.6, kind: 'special' },
      // 7: Exit Tunnel 1 soaring past the NE Observation Tower
      { pos: new THREE.Vector3(48, 38, -118), yaw: -1.85, radius: 5.2, kind: 'purple' },
      // 8: High alpine bank around NE Tower
      { pos: new THREE.Vector3(86, 44, -82), yaw: -2.65, radius: 5.2, kind: 'cyan' },
      // 9: Dive into Eastern Canyon Tunnel (aligned along +Z at x = 94, y = 28)
      { pos: new THREE.Vector3(94, 28, -50), yaw: Math.PI, radius: 5.0, kind: 'purple' },
      // 10: SPECIAL — Inside Eastern Canyon Tunnel!
      { pos: new THREE.Vector3(94, 28, -22), yaw: Math.PI, radius: 4.6, kind: 'special' },
      // 11: Sweep out over eastern slopes toward Slalom Pillars
      { pos: new THREE.Vector3(92, 24, 16), yaw: Math.PI + 0.2, radius: 5.2, kind: 'cyan' },
      // 12-13: Slalom weave through the southern stone monoliths
      { pos: new THREE.Vector3(73, 25, 50), yaw: 2.35, radius: 5.0, kind: 'purple' },
      { pos: new THREE.Vector3(38, 28, 74), yaw: 1.85, radius: 5.0, kind: 'cyan' },
      // 14: SPECIAL — High-altitude technical ring over the southern ridge
      { pos: new THREE.Vector3(-6, 36, 72), yaw: 1.45, radius: 4.7, kind: 'special' },
      // 15: Wide sweeping turn toward the Western Stone Archway
      { pos: new THREE.Vector3(-56, 28, 56), yaw: 0.85, radius: 5.2, kind: 'purple' },
      // 16: SPECIAL — Fly right through the Western Stone Archway!
      { pos: new THREE.Vector3(-86, 26, 22), yaw: 0, radius: 4.8, kind: 'special' },
      // 17: Final high-speed chicane past the NW Tower back to center
      { pos: new THREE.Vector3(-52, 26, -16), yaw: -0.95, radius: 5.2, kind: 'cyan' },
      // 18: FINISH LINE GATE overlooking the alpine plateau!
      { pos: new THREE.Vector3(0, 22, 6), yaw: -1.15, radius: 6.0, kind: 'finish' },
    ];

    defs.forEach((def, idx) => {
      const group = new THREE.Group();
      group.position.copy(def.pos);
      group.rotation.y = def.yaw;

      const baseHex =
        def.kind === 'finish'
          ? 0xf59e0b
          : def.kind === 'special'
            ? 0xf59e0b
            : def.kind === 'cyan'
              ? 0x06b6d4
              : 0xa855f7;

      const material = new THREE.MeshStandardMaterial({
        color: baseHex,
        emissive: baseHex,
        emissiveIntensity: 0.6,
        flatShading: true,
        roughness: 0.25,
        metalness: 0.3,
      });

      const torusGeo = new THREE.TorusGeometry(def.radius, def.kind === 'finish' ? 0.5 : 0.38, 7, 16);
      const mainTorus = new THREE.Mesh(torusGeo, material);
      mainTorus.castShadow = true;
      group.add(mainTorus);

      // Extra outer ring on Finish Gate
      if (def.kind === 'finish') {
        const outerFinish = new THREE.Mesh(
          new THREE.TorusGeometry(def.radius + 1.15, 0.22, 6, 16),
          new THREE.MeshStandardMaterial({
            color: 0xa855f7,
            emissive: 0xa855f7,
            emissiveIntensity: 0.85,
            flatShading: true,
            roughness: 0.25,
          })
        );
        group.add(outerFinish);
      }

      // Inner translucent glowing portal ring
      const innerMaterial = new THREE.MeshBasicMaterial({
        color: baseHex,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const innerRing = new THREE.Mesh(
        new THREE.RingGeometry(def.radius * 0.72, def.radius * 0.96, 16),
        innerMaterial
      );
      group.add(innerRing);

      // 4 Rotating target chevrons shown prominently on the active ring
      const beaconGroup = new THREE.Group();
      const chevronGeo = new THREE.ConeGeometry(0.55, 1.4, 4);
      const chevronMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      for (let c = 0; c < 4; c++) {
        const angle = (c * Math.PI) / 2;
        const chev = new THREE.Mesh(chevronGeo, chevronMat);
        chev.position.set(
          Math.cos(angle) * (def.radius + 1.55),
          Math.sin(angle) * (def.radius + 1.55),
          0
        );
        chev.rotation.z = angle + Math.PI / 2;
        beaconGroup.add(chev);
      }
      group.add(beaconGroup);

      // Ring normal vector pointing along ring's local Z
      const normal = new THREE.Vector3(0, 0, 1).applyAxisAngle(_up, def.yaw).normalize();

      const ringObj: RingObject = {
        def,
        group,
        mainTorus,
        innerRing,
        beaconGroup,
        material,
        innerMaterial,
        normal,
        passed: false,
      };
      this.styleRingVisual(ringObj, idx);
      this.rings.push(ringObj);
      this.scene.add(group);
    });
  }

  private styleRingVisual(ring: RingObject, idx: number): void {
    const isActive = idx === this.activeRingIdx;
    const isNext = idx === (this.activeRingIdx + 1) % this.rings.length;

    if (isActive) {
      ring.material.emissiveIntensity = 1.25;
      ring.material.opacity = 1;
      ring.material.transparent = false;
      ring.innerMaterial.opacity = 0.28;
      ring.beaconGroup.visible = true;
      ring.group.scale.setScalar(1);
    } else if (ring.passed) {
      ring.material.emissiveIntensity = 0.08;
      ring.material.transparent = true;
      ring.material.opacity = 0.28;
      ring.innerMaterial.opacity = 0.04;
      ring.beaconGroup.visible = false;
      ring.group.scale.setScalar(0.92);
    } else if (isNext) {
      ring.material.emissiveIntensity = 0.55;
      ring.material.transparent = true;
      ring.material.opacity = 0.82;
      ring.innerMaterial.opacity = 0.14;
      ring.beaconGroup.visible = false;
      ring.group.scale.setScalar(0.98);
    } else {
      ring.material.emissiveIntensity = 0.25;
      ring.material.transparent = true;
      ring.material.opacity = 0.5;
      ring.innerMaterial.opacity = 0.07;
      ring.beaconGroup.visible = false;
      ring.group.scale.setScalar(0.95);
    }
  }

  private buildParticlePools(): void {
    // 1. Ring pass burst particles
    const burstCount = 120;
    const burstGeo = new THREE.OctahedronGeometry(0.38, 0);
    const burstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, burstCount);
    this.burstMesh.frustumCulled = false;

    for (let i = 0; i < burstCount; i++) {
      this.burstParticles.push({
        active: false,
        pos: new THREE.Vector3(0, -500, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 1,
        color: new THREE.Color(0xffffff),
      });
      _dummy.position.set(0, -500, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.burstMesh.setMatrixAt(i, _dummy.matrix);
      this.burstMesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.burstMesh.instanceMatrix.needsUpdate = true;
    if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.burstMesh);

    // 2. Boost thruster trail particles
    const trailCount = 90;
    const trailGeo = new THREE.TetrahedronGeometry(0.28, 0);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });
    this.trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, trailCount);
    this.trailMesh.frustumCulled = false;

    for (let i = 0; i < trailCount; i++) {
      this.trailParticles.push({
        active: false,
        pos: new THREE.Vector3(0, -500, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.45,
        scale: 1,
        color: new THREE.Color(0xf59e0b),
      });
      _dummy.position.set(0, -500, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, _dummy.matrix);
      this.trailMesh.setColorAt(i, _color.setHex(0xf59e0b));
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;
    if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.trailMesh);
  }

  private spawnRingBurst(center: THREE.Vector3, kind: RingDef['kind']): void {
    const primaryHex =
      kind === 'special' || kind === 'finish'
        ? 0xf59e0b
        : kind === 'cyan'
          ? 0x06b6d4
          : 0xa855f7;
    const secondaryHex = kind === 'finish' ? 0xa855f7 : 0xffffff;

    let spawned = 0;
    const toSpawn = kind === 'finish' ? 48 : 30;

    for (let i = 0; i < this.burstParticles.length && spawned < toSpawn; i++) {
      const p = this.burstParticles[i];
      if (!p.active) {
        p.active = true;
        p.pos.copy(center);
        const theta = Math.random() * Math.PI * 2;
        const phi = (Math.random() - 0.5) * Math.PI;
        const spd = 10 + Math.random() * 18;
        p.vel.set(
          Math.cos(theta) * Math.cos(phi) * spd,
          Math.sin(phi) * spd + 3,
          Math.sin(theta) * Math.cos(phi) * spd
        );
        p.life = 0;
        p.maxLife = 0.55 + Math.random() * 0.45;
        p.scale = 0.7 + Math.random() * 1.1;
        p.color.setHex(spawned % 3 === 0 ? secondaryHex : primaryHex);
        spawned++;
      }
    }
  }

  private spawnTrailParticle(): void {
    for (let i = 0; i < this.trailParticles.length; i++) {
      const p = this.trailParticles[i];
      if (!p.active) {
        p.active = true;
        // Spawn behind drone rear thruster
        _v1.set((Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.2, 1.05);
        _v1.applyAxisAngle(_up, this.droneYaw);
        p.pos.copy(this.dronePos).add(_v1);

        _v2.set((Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 2.5, 6 + Math.random() * 4);
        _v2.applyAxisAngle(_up, this.droneYaw);
        p.vel.copy(_v2);

        p.life = 0;
        p.maxLife = 0.28 + Math.random() * 0.2;
        p.scale = 0.75 + Math.random() * 0.55;
        p.color.setHex(Math.random() > 0.35 ? 0xf59e0b : 0xa855f7);
        return;
      }
    }
  }

  // ==================== INPUT HANDLERS ====================

  private handleResize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.sound.unlock();
    const code = e.code;

    if (this.screen === 'playing') {
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      if (!e.repeat) {
        if (code === 'KeyC') {
          this.keyboardToggleCamQueue = true;
        } else if (code === 'KeyQ') {
          this.keyboardManeuverQueue = -1;
        } else if (code === 'KeyE') {
          this.keyboardManeuverQueue = 1;
        } else if (code === 'Escape') {
          this.callbacks.onPauseRequest();
        }
      }
    }

    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.screen !== 'playing' || !this.pointerLocked) return;
    this.mouseYawDelta += e.movementX;
  }

  private handleCanvasClick(): void {
    this.sound.unlock();
    if (this.screen === 'playing' && !this.pointerLocked) {
      try {
        this.renderer.domElement.requestPointerLock?.();
      } catch {
        // Ignore if browser rejects pointer lock
      }
    }
  }

  private handlePointerLockChange(): void {
    const locked = document.pointerLockElement === this.renderer.domElement;
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;

    // If user pressed Esc to exit Pointer Lock while playing, pause gracefully
    if (wasLocked && !locked && this.screen === 'playing') {
      this.callbacks.onPauseRequest();
    }
    this.emitTelemetry();
  }

  // ==================== MAIN SIMULATION LOOP ====================

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private tick = (): void => {
    if (this.disposed) return;

    const nowMs = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;
    this.elapsedClock += dt;

    // Poll gamepad menu navigation when not actively flying
    if (this.screen !== 'playing') {
      const nav = this.gamepad.pollMenu(nowMs, this.settings.deadzone);
      if (
        nav.up ||
        nav.down ||
        nav.left ||
        nav.right ||
        nav.confirm ||
        nav.back ||
        nav.pause
      ) {
        this.callbacks.onMenuNav?.(nav);
      }
    }

    // Drift clouds gently
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += (c.userData.speed as number) * dt;
      if (c.position.x > 340) c.position.x = -340;
    }

    // Animate active target ring pulse & beacon rotation
    this.animateRings(dt);

    if (this.screen === 'playing') {
      this.updateFlight(dt);
    } else if (this.screen === 'menu') {
      this.updateMenuShowcase(dt);
    }

    // Update pooled particles
    this.updateParticles(dt);

    // Keep shadow frustum centered near the drone for crisp local shadows
    this.sunLight.position.set(
      this.dronePos.x + 115,
      195,
      this.dronePos.z + 95
    );
    this.sunLight.target.position.set(this.dronePos.x, 12, this.dronePos.z);

    this.renderer.render(this.scene, this.camera);

    // Emit HUD telemetry at ~30Hz (and immediately on major events)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.033) {
      this.hudEmitAccum = 0;
      this.emitTelemetry();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private animateRings(dt: number): void {
    const pulse = 1 + Math.sin(this.elapsedClock * 5.2) * 0.055;
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (i === this.activeRingIdx) {
        r.group.scale.setScalar(pulse);
        r.beaconGroup.rotation.z += dt * 1.9;
        r.material.emissiveIntensity = 1.15 + Math.sin(this.elapsedClock * 6.5) * 0.35;
      }
    }
  }

  private updateMenuShowcase(dt: number): void {
    // Smooth scenic orbital flyover around the sunlit alpine island & hovering drone
    const t = this.elapsedClock * 0.16;
    const padY = getTerrainHeight(0, 6);
    this.dronePos.set(0, padY + 5.5 + Math.sin(this.elapsedClock * 2.2) * 0.45, 6);
    this.droneYaw = Math.sin(this.elapsedClock * 0.5) * 0.22;
    this.visualPitch = 0;
    this.visualRoll = Math.sin(this.elapsedClock * 1.1) * 0.06;
    this.visualYawSlip = 0;
    this.droneVisual.visible = true;
    this.syncDroneTransform();
    this.spinPropellers(dt, 0.35);

    const radius = 26;
    this.camera.position.set(
      Math.sin(t) * radius,
      padY + 13.5 + Math.sin(t * 1.5) * 2.5,
      6 + Math.cos(t) * radius
    );
    this.camera.lookAt(0, padY + 6.5, -14);
  }

  private updateFlight(dt: number): void {
    const gpInput = this.gamepad.pollFlight(this.settings);

    if (gpInput.pausePressed) {
      this.callbacks.onPauseRequest();
      return;
    }

    if (gpInput.toggleCameraPressed || this.keyboardToggleCamQueue) {
      this.keyboardToggleCamQueue = false;
      this.toggleCamera();
    }

    // Merge Keyboard + Mouse + Gamepad inputs
    const ySign = this.settings.invertY ? -1 : 1;
    let kbForward = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) kbForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) kbForward -= 1;

    let kbStrafe = 0;
    if (this.keys.has('KeyD')) kbStrafe += 1;
    if (this.keys.has('KeyA')) kbStrafe -= 1;

    let kbVertical = 0;
    if (this.keys.has('Space')) kbVertical += 1;
    if (
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyX')
    ) {
      kbVertical -= 1;
    }

    let kbYaw = 0;
    if (this.keys.has('ArrowRight')) kbYaw += 1;
    if (this.keys.has('ArrowLeft')) kbYaw -= 1;

    const kbBoost =
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const forwardInput = THREE.MathUtils.clamp(kbForward * ySign + gpInput.forward, -1, 1);
    const strafeInput = THREE.MathUtils.clamp(kbStrafe + gpInput.strafe, -1, 1);
    const verticalInput = THREE.MathUtils.clamp(kbVertical + gpInput.vertical, -1, 1);
    const yawInput = THREE.MathUtils.clamp(kbYaw + gpInput.yaw, -1, 1);

    // Yaw rotation (keyboard/gamepad + gentle banked turn when moving sideways + optional Pointer Lock mouse)
    const yawRate = 2.15 * this.settings.sensitivity;
    const bankTurnFactor = 0.42 + Math.max(0, forwardInput) * 0.16;
    const combinedYaw = THREE.MathUtils.clamp(
      yawInput + strafeInput * bankTurnFactor,
      -1.25,
      1.25
    );
    this.droneYaw -= combinedYaw * yawRate * dt;
    if (this.mouseYawDelta !== 0) {
      this.droneYaw -= this.mouseYawDelta * 0.0024 * this.settings.sensitivity;
      this.mouseYawDelta = 0;
    }

    // Maneuver (Barrel Roll / 360° Flip) trigger
    const reqManeuver =
      gpInput.maneuverDir !== 0 ? gpInput.maneuverDir : this.keyboardManeuverQueue;
    this.keyboardManeuverQueue = 0;

    if (this.maneuverCooldownTimer > 0) {
      this.maneuverCooldownTimer = Math.max(0, this.maneuverCooldownTimer - dt);
    }
    if (this.maneuverBonusTimer > 0) {
      this.maneuverBonusTimer = Math.max(0, this.maneuverBonusTimer - dt);
    }

    if (reqManeuver !== 0 && !this.maneuverActive && this.maneuverCooldownTimer <= 0) {
      this.maneuverActive = true;
      this.maneuverTimer = 0;
      this.maneuverDir = reqManeuver;
      this.maneuverCooldownTimer = this.maneuverCooldownDuration;
      this.maneuverBonusTimer = 1.65; // Active during flip + generous post-flip window
      this.sound.playManeuverWhoosh();
      this.gamepad.vibrate(this.settings.vibration, 110, 0.45, 0.15);

      // Crisp lateral dodge burst in maneuver direction
      _right.set(Math.cos(this.droneYaw), 0, -Math.sin(this.droneYaw));
      this.droneVel.addScaledVector(_right, reqManeuver * 12);
    }

    let maneuverRollAngle = 0;
    if (this.maneuverActive) {
      this.maneuverTimer += dt;
      const t = Math.min(1, this.maneuverTimer / this.maneuverDuration);
      // Smooth ease-in-out 360 degree roll
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      maneuverRollAngle = -this.maneuverDir * eased * Math.PI * 2;
      if (t >= 1) {
        this.maneuverActive = false;
        maneuverRollAngle = 0;
      }
    }

    // Boost system
    const wantsBoost = kbBoost || gpInput.boost;
    if (wantsBoost && this.boostEnergy > 2) {
      this.isBoosting = true;
      this.boostEnergy = Math.max(0, this.boostEnergy - 30 * dt);
      this.boostRechargeDelay = 0.35;
    } else {
      this.isBoosting = false;
      if (this.boostRechargeDelay > 0) {
        this.boostRechargeDelay -= dt;
      } else {
        this.boostEnergy = Math.min(100, this.boostEnergy + 13 * dt);
      }
    }

    // Horizontal basis vectors from droneYaw (0 faces -Z)
    _forward.set(-Math.sin(this.droneYaw), 0, -Math.cos(this.droneYaw));
    _right.set(Math.cos(this.droneYaw), 0, -Math.sin(this.droneYaw));

    // Acceleration & Light Inertia Physics
    const accelHoriz = this.isBoosting ? 115 : 68;
    const accelVert = this.isBoosting ? 58 : 42;
    const maxSpeed = this.isBoosting ? 62 : 38;

    _v1.set(0, 0, 0);
    _v1.addScaledVector(_forward, forwardInput * accelHoriz);
    _v1.addScaledVector(_right, strafeInput * accelHoriz * 0.85);
    // Automatic forward push when holding Boost with no pitch input
    if (this.isBoosting && Math.abs(forwardInput) < 0.15) {
      _v1.addScaledVector(_forward, 58);
    }
    _v1.y = verticalInput * accelVert;

    this.droneVel.addScaledVector(_v1, dt);

    // Aerodynamic drag & natural hover stabilization when inputs released
    const horizDrag = Math.exp(-2.15 * dt);
    const vertDrag = Math.exp(-3.1 * dt);
    this.droneVel.x *= horizDrag;
    this.droneVel.z *= horizDrag;
    this.droneVel.y *= vertDrag;

    // Clamp max velocity
    const speed = this.droneVel.length();
    if (speed > maxSpeed) {
      this.droneVel.multiplyScalar(maxSpeed / speed);
    }

    // Integrate position
    this.prevDronePos.copy(this.dronePos);
    this.dronePos.addScaledVector(this.droneVel, dt);

    // Soft Collisions (Terrain, Water, Ceiling, Arena Boundary & Obstacles)
    if (this.collisionCooldown > 0) this.collisionCooldown -= dt;
    this.resolveCollisions();

    // Pronounced visual pitch, roll & yaw slip proportional to movement and inputs
    const localForwardSpeed = this.droneVel.dot(_forward);
    const localStrafeSpeed = this.droneVel.dot(_right);

    const boostPitchExtra = this.isBoosting ? -0.14 : 0;
    const targetPitch = THREE.MathUtils.clamp(
      -forwardInput * 0.36 -
        localForwardSpeed * 0.012 +
        boostPitchExtra +
        verticalInput * 0.07,
      -0.72,
      0.64
    );
    const targetRoll = THREE.MathUtils.clamp(
      -strafeInput * 0.44 - localStrafeSpeed * 0.015 - yawInput * 0.24,
      -0.82,
      0.82
    );
    const targetYawSlip = THREE.MathUtils.clamp(
      -strafeInput * 0.22 - yawInput * 0.14,
      -0.32,
      0.32
    );

    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, targetPitch, 11, dt);
    this.visualRoll = THREE.MathUtils.damp(this.visualRoll, targetRoll, 11, dt);
    this.visualYawSlip = THREE.MathUtils.damp(this.visualYawSlip, targetYawSlip, 10, dt);

    // Update drone mesh, propellers & boost core
    this.syncDroneTransform(maneuverRollAngle);
    const speedNorm = THREE.MathUtils.clamp(speed / 45, 0, 1.35);
    this.spinPropellers(dt, 0.45 + speedNorm * 0.75 + (this.isBoosting ? 0.55 : 0));
    this.boostCoreMat.emissiveIntensity = this.isBoosting ? 3.2 : 0.45;

    // Spawn boost trail particles
    if (this.isBoosting) {
      this.trailSpawnAccum += dt;
      while (this.trailSpawnAccum >= 0.018) {
        this.trailSpawnAccum -= 0.018;
        this.spawnTrailParticle();
      }
    }

    // Update real-time Web Audio engine & lateral wind
    const lateralNorm = THREE.MathUtils.clamp(Math.abs(localStrafeSpeed) / 28, 0, 1);
    const verticalNorm = THREE.MathUtils.clamp(Math.abs(this.droneVel.y) / 22, 0, 1);
    this.sound.updateFlightAudio(speedNorm, lateralNorm, verticalNorm, this.isBoosting);

    // Update camera (3rd Person Spring Follow or FPV)
    this.updateCamera(dt, maneuverRollAngle, localStrafeSpeed);

    // Check active ring traversal
    this.checkRingPass();

    // Update race timers
    this.elapsedTime += dt;
    if (this.gameMode === 'arcade') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 0) {
        this.screen = 'timeout';
        this.sound.setFlightActive(false);
        this.releasePointerLock();
        this.emitTelemetry();
        this.callbacks.onTimeout({
          score: this.score,
          elapsedTime: this.elapsedTime,
          maxCombo: this.maxCombo,
          ringsPassed: this.ringsPassed,
        });
      }
    }
  }

  private resolveCollisions(): void {
    const droneRadius = 1.25;
    let collided = false;
    let impactStrength = 0;

    // 1. Terrain & Ocean floor collision
    const groundY = Math.max(0.2, getTerrainHeight(this.dronePos.x, this.dronePos.z));
    if (this.dronePos.y < groundY + droneRadius) {
      const penSpeed = Math.abs(this.droneVel.y);
      this.dronePos.y = groundY + droneRadius;
      this.droneVel.y = Math.max(5.5, penSpeed * 0.45);
      this.droneVel.x *= 0.72;
      this.droneVel.z *= 0.72;
      if (penSpeed > 3.5) {
        collided = true;
        impactStrength = Math.max(impactStrength, penSpeed / 25);
      }
    }

    // 2. Soft sky ceiling
    if (this.dronePos.y > ARENA_MAX_ALTITUDE) {
      this.dronePos.y = ARENA_MAX_ALTITUDE;
      if (this.droneVel.y > 0) this.droneVel.y *= -0.2;
    }

    // 3. Soft perimeter wind wall around the island
    const distFromCenter = Math.hypot(this.dronePos.x, this.dronePos.z);
    if (distFromCenter > ARENA_MAX_RADIUS) {
      const nx = this.dronePos.x / distFromCenter;
      const nz = this.dronePos.z / distFromCenter;
      this.dronePos.x = nx * ARENA_MAX_RADIUS;
      this.dronePos.z = nz * ARENA_MAX_RADIUS;
      const outDot = this.droneVel.x * nx + this.droneVel.z * nz;
      if (outDot > 0) {
        this.droneVel.x -= nx * outDot * 1.4;
        this.droneVel.z -= nz * outDot * 1.4;
      }
    }

    // 4. Obstacle colliders (Boxes & Cylinders)
    for (let i = 0; i < this.colliders.length; i++) {
      const col = this.colliders[i];
      if (col.type === 'cylinder') {
        if (
          this.dronePos.y + droneRadius < col.minY ||
          this.dronePos.y - droneRadius > col.maxY
        ) {
          continue;
        }
        const dx = this.dronePos.x - col.x;
        const dz = this.dronePos.z - col.z;
        const dSq = dx * dx + dz * dz;
        const minDist = col.radius + droneRadius;
        if (dSq < minDist * minDist) {
          const dist = Math.sqrt(dSq) || 0.001;
          const nx = dx / dist;
          const nz = dz / dist;
          this.dronePos.x = col.x + nx * (minDist + 0.05);
          this.dronePos.z = col.z + nz * (minDist + 0.05);
          const vDot = this.droneVel.x * nx + this.droneVel.z * nz;
          if (vDot < 0) {
            this.droneVel.x -= nx * vDot * 1.55;
            this.droneVel.z -= nz * vDot * 1.55;
            impactStrength = Math.max(impactStrength, Math.abs(vDot) / 22);
          } else {
            this.droneVel.x += nx * 6;
            this.droneVel.z += nz * 6;
          }
          collided = true;
        }
      } else {
        // AABB closest-point sphere collision
        const cx = THREE.MathUtils.clamp(this.dronePos.x, col.minX, col.maxX);
        const cy = THREE.MathUtils.clamp(this.dronePos.y, col.minY, col.maxY);
        const cz = THREE.MathUtils.clamp(this.dronePos.z, col.minZ, col.maxZ);

        const dx = this.dronePos.x - cx;
        const dy = this.dronePos.y - cy;
        const dz = this.dronePos.z - cz;
        const dSq = dx * dx + dy * dy + dz * dz;

        if (dSq < droneRadius * droneRadius) {
          const dist = Math.sqrt(dSq);
          let nx = 0;
          let ny = 1;
          let nz = 0;

          if (dist > 0.0001) {
            nx = dx / dist;
            ny = dy / dist;
            nz = dz / dist;
            const push = droneRadius - dist + 0.05;
            this.dronePos.x += nx * push;
            this.dronePos.y += ny * push;
            this.dronePos.z += nz * push;
          } else {
            // Inside box fallback: push out along top/closest face
            this.dronePos.y = col.maxY + droneRadius + 0.05;
          }

          const vDot = this.droneVel.x * nx + this.droneVel.y * ny + this.droneVel.z * nz;
          if (vDot < 0) {
            this.droneVel.x -= nx * vDot * 1.55;
            this.droneVel.y -= ny * vDot * 1.45;
            this.droneVel.z -= nz * vDot * 1.55;
            impactStrength = Math.max(impactStrength, Math.abs(vDot) / 22);
          } else {
            this.droneVel.x += nx * 5;
            this.droneVel.y += ny * 5;
            this.droneVel.z += nz * 5;
          }
          collided = true;
        }
      }
    }

    if (collided && this.collisionCooldown <= 0) {
      this.collisionCooldown = 0.48;
      this.collisionTick++;
      this.combo = 1; // Soft collision resets combo without locking the drone
      this.sound.playCollision(Math.max(0.45, impactStrength));
      this.gamepad.vibrate(this.settings.vibration, 180, 0.35, 0.8);
      this.emitTelemetry();
    }
  }

  private checkRingPass(): void {
    const ring = this.rings[this.activeRingIdx];
    if (!ring) return;

    // Plane crossing or generous radial sphere check (handles high-speed Turbo cleanly)
    _v1.subVectors(this.prevDronePos, ring.def.pos);
    _v2.subVectors(this.dronePos, ring.def.pos);

    const prevSide = _v1.dot(ring.normal);
    const currSide = _v2.dot(ring.normal);
    const crossedPlane =
      (prevSide <= 0 && currSide >= 0) || (prevSide >= 0 && currSide <= 0);

    let passed = false;
    const hitRadius = ring.def.radius + 1.35;

    if (crossedPlane) {
      const denom = Math.abs(prevSide - currSide) || 0.0001;
      const t = THREE.MathUtils.clamp(Math.abs(prevSide) / denom, 0, 1);
      _v3.copy(this.prevDronePos).lerp(this.dronePos, t);
      if (_v3.distanceTo(ring.def.pos) <= hitRadius) {
        passed = true;
      }
    } else if (_v2.length() <= ring.def.radius * 0.92) {
      passed = true;
    }

    if (!passed) return;

    // Award points, combo, boost, time & effects!
    const isSpecial = ring.def.kind === 'special';
    const isFinish = ring.def.kind === 'finish';
    const hasManeuverBonus = this.maneuverBonusTimer > 0;

    const basePoints = isFinish ? 500 : isSpecial ? 250 : 100;
    const comboMult = this.combo;
    let gained = basePoints * comboMult;
    if (hasManeuverBonus) {
      gained = Math.round(gained * 1.5);
    }

    this.score += gained;
    this.ringsPassed++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    // Recharge Boost
    const boostAdd = isSpecial || isFinish ? 48 : 18;
    this.boostEnergy = Math.min(100, this.boostEnergy + boostAdd);

    // Add extra time in Arcade mode
    const timeBonus = isSpecial ? 6.5 : 4.5;
    if (this.gameMode === 'arcade' && !isFinish) {
      this.timeLeft = Math.min(99, this.timeLeft + timeBonus);
    }

    // Play combo-scaled arpeggio & vibration
    this.sound.playRingPass(this.combo, isSpecial, hasManeuverBonus, isFinish);
    this.gamepad.vibrate(
      this.settings.vibration,
      isSpecial || isFinish ? 160 : 95,
      isSpecial || isFinish ? 0.7 : 0.45,
      isSpecial || isFinish ? 0.5 : 0.2
    );

    // Burst particles at ring
    this.spawnRingBurst(ring.def.pos, ring.def.kind);

    // Build score popup
    const parts: string[] = [];
    if (hasManeuverBonus) parts.push('+50% Bônus de Manobra');
    if (isSpecial) parts.push('Recarga de Turbo');
    if (this.gameMode === 'arcade' && !isFinish) parts.push(`+${timeBonus.toFixed(1)}s`);
    if (isFinish) parts.push('Linha de Chegada!');

    this.popupSeq++;
    this.lastPopup = {
      id: this.popupSeq,
      points: gained,
      label: hasManeuverBonus
        ? `+${gained} MANOBRA!`
        : isFinish
          ? `+${gained} CHEGADA!`
          : isSpecial
            ? `+${gained} ESPECIAL`
            : `+${gained} PTS`,
      sublabel: parts.join(' · '),
      accent: isSpecial || isFinish || hasManeuverBonus ? 'amber' : ring.def.kind === 'cyan' ? 'cyan' : 'purple',
    };

    // Increment combo up to x5 for the next ring
    this.combo = Math.min(5, this.combo + 1);
    ring.passed = true;

    // Advance circuit
    if (isFinish && this.gameMode === 'arcade') {
      this.styleRingVisual(ring, this.activeRingIdx);
      this.screen = 'finished';
      this.sound.setFlightActive(false);
      this.releasePointerLock();
      this.emitTelemetry();
      this.callbacks.onRaceFinished({
        score: this.score,
        elapsedTime: this.elapsedTime,
        maxCombo: this.maxCombo,
        ringsPassed: this.ringsPassed,
      });
      return;
    }

    // Advance to next ring (wraps seamlessly in Free Flight mode)
    const prevIdx = this.activeRingIdx;
    this.activeRingIdx = (this.activeRingIdx + 1) % this.rings.length;
    if (this.activeRingIdx === 0 && this.gameMode === 'free') {
      this.rings.forEach((r) => (r.passed = false));
    }

    this.styleRingVisual(this.rings[prevIdx], prevIdx);
    this.styleRingVisual(this.rings[this.activeRingIdx], this.activeRingIdx);
    const nextAfter = (this.activeRingIdx + 1) % this.rings.length;
    this.styleRingVisual(this.rings[nextAfter], nextAfter);

    this.emitTelemetry();
  }

  private syncDroneTransform(maneuverRollAngle = 0): void {
    this.droneRoot.position.copy(this.dronePos);
    _euler.set(
      this.visualPitch,
      this.droneYaw + this.visualYawSlip,
      this.visualRoll + maneuverRollAngle,
      'YXZ'
    );
    this.droneRoot.quaternion.setFromEuler(_euler);

    // Ground contact shadow positioned directly below the drone on terrain
    const groundY = Math.max(0.05, getTerrainHeight(this.dronePos.x, this.dronePos.z));
    const altAboveGround = Math.max(0, this.dronePos.y - groundY);
    this.contactShadow.position.set(this.dronePos.x, groundY + 0.08, this.dronePos.z);
    const shadowScale = THREE.MathUtils.clamp(1 + altAboveGround * 0.04, 1, 2.4);
    this.contactShadow.scale.setScalar(shadowScale);
    (this.contactShadow.material as THREE.MeshBasicMaterial).opacity =
      THREE.MathUtils.clamp(0.52 - altAboveGround * 0.022, 0.04, 0.52);
  }

  private spinPropellers(dt: number, throttleFactor: number): void {
    const spinRate = 28 + throttleFactor * 48;
    for (let i = 0; i < this.propellers.length; i++) {
      const p = this.propellers[i];
      const dir = (p.userData.spinDir as number) || 1;
      p.rotation.y += dir * spinRate * dt;
      const blur = this.propBlurMeshes[i];
      if (blur) {
        (blur.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(
          0.08 + throttleFactor * 0.14,
          0.08,
          0.26
        );
      }
    }
  }

  private updateCamera(dt: number, maneuverRollAngle: number, localStrafeSpeed: number): void {
    const targetFov = this.settings.fov + (this.isBoosting ? (this.cameraMode === 'fpv' ? 11 : 13) : 0);
    this.currentFov = THREE.MathUtils.damp(this.currentFov, targetFov, 7, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    if (this.cameraMode === 'fpv') {
      // First-person cockpit camera mounted at front of drone
      _v1.set(0, 0.18, -0.68).applyQuaternion(this.droneRoot.quaternion);
      this.camera.position.copy(this.dronePos).add(_v1);

      // Inherit drone pitch, yaw, and subtle roll (+ maneuver roll!)
      _euler.set(
        this.visualPitch * 0.72,
        this.droneYaw,
        this.visualRoll * 0.85 + maneuverRollAngle,
        'YXZ'
      );
      this.camera.quaternion.setFromEuler(_euler);
    } else {
      // Elastic spring-follow Third Person camera
      const followDist = this.isBoosting ? 8.8 : 7.6;
      const followHeight = 2.65;

      _forward.set(-Math.sin(this.droneYaw), 0, -Math.cos(this.droneYaw));
      _right.set(Math.cos(this.droneYaw), 0, -Math.sin(this.droneYaw));

      _camTargetPos
        .copy(this.dronePos)
        .addScaledVector(_forward, -followDist)
        .addScaledVector(_right, -localStrafeSpeed * 0.035);
      _camTargetPos.y += followHeight - this.droneVel.y * 0.035;

      // Prevent camera from clipping under terrain
      const camGround = Math.max(0.8, getTerrainHeight(_camTargetPos.x, _camTargetPos.z));
      if (_camTargetPos.y < camGround + 1.4) {
        _camTargetPos.y = camGround + 1.4;
      }

      const posLambda = this.isBoosting ? 7.5 : 9.0;
      this.camPos.x = THREE.MathUtils.damp(this.camPos.x, _camTargetPos.x, posLambda, dt);
      this.camPos.y = THREE.MathUtils.damp(this.camPos.y, _camTargetPos.y, posLambda, dt);
      this.camPos.z = THREE.MathUtils.damp(this.camPos.z, _camTargetPos.z, posLambda, dt);

      _camLookTarget.copy(this.dronePos).addScaledVector(_forward, 9.5);
      _camLookTarget.y += 0.65;

      this.camLook.x = THREE.MathUtils.damp(this.camLook.x, _camLookTarget.x, 14, dt);
      this.camLook.y = THREE.MathUtils.damp(this.camLook.y, _camLookTarget.y, 14, dt);
      this.camLook.z = THREE.MathUtils.damp(this.camLook.z, _camLookTarget.z, 14, dt);

      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      // Expressive cinematic camera banking on lateral turns
      const targetBank = THREE.MathUtils.clamp(this.visualRoll * 0.28, -0.18, 0.18);
      this.camBankRoll = THREE.MathUtils.damp(this.camBankRoll, targetBank, 8.5, dt);
      _quat.setFromAxisAngle(_v4.set(0, 0, 1), this.camBankRoll);
      this.camera.quaternion.multiply(_quat);
    }
  }

  private updateParticles(dt: number): void {
    // Update burst particles
    let burstDirty = false;
    for (let i = 0; i < this.burstParticles.length; i++) {
      const p = this.burstParticles[i];
      if (!p.active) continue;
      burstDirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _dummy.position.set(0, -500, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.burstMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-2.2 * dt));
      const t = 1 - p.life / p.maxLife;
      _dummy.position.copy(p.pos);
      _dummy.rotation.set(p.life * 6, p.life * 4, 0);
      _dummy.scale.setScalar(Math.max(0.01, p.scale * t));
      _dummy.updateMatrix();
      this.burstMesh.setMatrixAt(i, _dummy.matrix);
      this.burstMesh.setColorAt(i, p.color);
    }
    if (burstDirty) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
      if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
    }

    // Update boost trail particles
    let trailDirty = false;
    for (let i = 0; i < this.trailParticles.length; i++) {
      const p = this.trailParticles[i];
      if (!p.active) continue;
      trailDirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _dummy.position.set(0, -500, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.trailMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      const t = 1 - p.life / p.maxLife;
      _dummy.position.copy(p.pos);
      _dummy.rotation.set(p.life * 9, p.life * 7, 0);
      _dummy.scale.setScalar(Math.max(0.01, p.scale * t));
      _dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, _dummy.matrix);
      this.trailMesh.setColorAt(i, p.color);
    }
    if (trailDirty) {
      this.trailMesh.instanceMatrix.needsUpdate = true;
      if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    }
  }

  private computeRingIndicator(): HudTelemetry['ringIndicator'] {
    const ring = this.rings[this.activeRingIdx];
    if (!ring) {
      return {
        visible: false,
        onScreen: true,
        xPercent: 50,
        yPercent: 50,
        angleDeg: 0,
        distance: 0,
        isSpecial: false,
        isFinish: false,
      };
    }

    const distance = Math.round(this.dronePos.distanceTo(ring.def.pos));
    const isSpecial = ring.def.kind === 'special';
    const isFinish = ring.def.kind === 'finish';

    this.camera.updateMatrixWorld();
    _projVec.copy(ring.def.pos).project(this.camera);

    // Check whether target is in front of camera
    _v1.subVectors(ring.def.pos, this.camera.position);
    this.camera.getWorldDirection(_v2);
    const inFront = _v1.dot(_v2) > 0;

    let nx = _projVec.x;
    let ny = _projVec.y;

    const onScreen = inFront && Math.abs(nx) <= 0.88 && Math.abs(ny) <= 0.84;

    if (!inFront) {
      nx = -nx;
      ny = -ny;
      // Push to screen border when behind camera
      const mag = Math.hypot(nx, ny) || 1;
      nx /= mag;
      ny /= mag;
    }

    if (onScreen) {
      return {
        visible: false,
        onScreen: true,
        xPercent: (nx * 0.5 + 0.5) * 100,
        yPercent: (-ny * 0.5 + 0.5) * 100,
        angleDeg: 0,
        distance,
        isSpecial,
        isFinish,
      };
    }

    // Clamp to an elliptical safe border inside viewport
    const angle = Math.atan2(-ny, nx); // screen coords (+Y down)
    const edgeX = Math.cos(angle) * 41;
    const edgeY = Math.sin(angle) * 39;

    return {
      visible: true,
      onScreen: false,
      xPercent: 50 + edgeX,
      yPercent: 50 + edgeY,
      angleDeg: (angle * 180) / Math.PI,
      distance,
      isSpecial,
      isFinish,
    };
  }

  private emitTelemetry(): void {
    const speedKmh = Math.round(this.droneVel.length() * 3.6);
    const yawDeg = (((-this.droneYaw * 180) / Math.PI) % 360 + 360) % 360;

    this.callbacks.onTelemetry({
      speedKmh,
      altitude: Math.max(0, Math.round(this.dronePos.y)),
      boost: Math.round(this.boostEnergy),
      isBoosting: this.isBoosting,
      maneuverCooldown:
        1 - this.maneuverCooldownTimer / this.maneuverCooldownDuration,
      isManeuvering: this.maneuverActive,
      maneuverBonusActive: this.maneuverBonusTimer > 0,
      cameraMode: this.cameraMode,
      pitchRad: this.visualPitch,
      rollRad: this.visualRoll,
      yawDeg: Math.round(yawDeg),
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      ringsPassed: this.ringsPassed,
      totalRings: this.rings.length,
      timeLeft: this.timeLeft,
      elapsedTime: this.elapsedTime,
      ringIndicator: this.computeRingIndicator(),
      gamepadConnected: this.gamepad.connected,
      gamepadName: this.gamepad.gamepadName,
      pointerLocked: this.pointerLocked,
      collisionTick: this.collisionTick,
      lastPopup: this.lastPopup,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    this.releasePointerLock();

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    this.renderer.domElement.removeEventListener('click', this.onCanvasClickBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);

    // Traverse and dispose all GPU resources cleanly
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material?.dispose();
        }
      }
    });

    if (this.scene.environment) {
      this.scene.environment.dispose();
    }

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
