import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  classifyGoalPostHit,
  isTopCorner,
  type DivePayload,
  type KickStyle,
  type PlayerProfile,
  type PostHitType,
  type PvPTurnResolution,
  type ShotPayload,
} from '../../shared/multiplayer';
import type {
  Difficulty,
  GameMode,
  GameState,
  KickOutcome,
  KickRecord,
  LiveHudSnapshot,
  MatchEndData,
  OutcomeBanner,
  TurnRole,
} from '../types/game';
import { soundEngine } from '../utils/sound';
import { triggerHaptic } from '../utils/telegram';
import { PlayerRig, type PlayerAnimState } from './playerRig';
import {
  GOAL_DEPTH,
  GOAL_HALF_W,
  GOAL_HEIGHT,
  PENALTY_SPOT_Z,
  Stadium3D,
} from './stadium';
import { createBallTexture, createRadialShadowTexture } from './textures';

const DUEL_ROUNDS = 5;
const STREAK_LIVES = 3;
const BALL_RADIUS = 0.135; // slightly larger than 0.11m for broadcast legibility

const GOAL_COMMENTS = [
  'Darvoza to‘ri larzaga keldi! Haqiqiy gol!',
  'Darvozabon uchdi, lekin to‘pga yeta olmadi!',
  'Sovuqqon va aniq zarba — super!',
];
const CORNER_COMMENTS = [
  'O‘rgimchak uyi! PlayStation gol!',
  'Yetib bo‘lmas burchak — darvozabon chorasiz!',
];
const SAVE_COMMENTS = [
  'Dahshatli seyf! Darvozabon qahramon!',
  'Qo‘lqop bilan urib qaytardi — ajoyib!',
];
const POST_COMMENTS = [
  'Ustun! Bir necha santimetr yetmadi!',
  'Darvoza temiri larzaga keldi!',
];

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

// Reusable scratch vectors (zero per-frame GC allocations)
const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _camCurrentLook = new THREE.Vector3(0, 1.35, 0);
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _hitPoint = new THREE.Vector3();
const _goalPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

interface Particle3D {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  gravity: number;
  rotSpeed: THREE.Vector3;
}

interface ShotPlan {
  targetX: number; // -1.25 .. 1.25
  targetY: number; // 0.05 .. 1.22
  curve: number;
  power: number;
  speedKmh: number;
  duration: number;
  fromOpponent: boolean;
  style: KickStyle;
}

interface EngineCallbacks {
  onHudUpdate: (snapshot: LiveHudSnapshot) => void;
  onMatchEnd: (data: MatchEndData) => void;
  onOnlineShotSubmit?: (shot: ShotPayload) => void;
  onOnlineDiveSubmit?: (dive: DivePayload) => void;
}

export interface PenaltyEngineOptions {
  difficulty: Difficulty;
  mode: GameMode;
  playerProfile: PlayerProfile;
  guestProfile: PlayerProfile;
  bestDuelPoints: number;
  bestStreak: number;
}

export class PenaltyEngine3D {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private stadium: Stadium3D;
  private strikerRig: PlayerRig;
  private keeperRig: PlayerRig;
  private ballMesh: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private pmremGenerator: THREE.PMREMGenerator;
  private envTex: THREE.Texture;
  private isSoftwareGl: boolean;

  // Aim visuals in 3D space (smooth glowing drawn curve line + subtle beads + reticle)
  private readonly aimDots: THREE.Mesh[] = [];
  private readonly aimLine: THREE.Line;
  private readonly aimLineGeo: THREE.BufferGeometry;
  private readonly aimLineMat: THREE.LineBasicMaterial;
  private readonly reticleMesh: THREE.Mesh;
  private readonly reticleInnerMesh: THREE.Mesh;
  private readonly ballRingGroup = new THREE.Group();
  private readonly ballRingOuter: THREE.Mesh;
  private readonly ballRingInner: THREE.Mesh;
  private readonly ballRingTicks: THREE.Mesh[] = [];
  private readonly trailMeshes: THREE.Mesh[] = [];
  private readonly trailHistory: THREE.Vector3[] = [];
  private particles: Particle3D[] = [];
  private readonly particleGroup = new THREE.Group();
  private readonly mistPoints: THREE.Points;
  private readonly mistPositions: Float32Array;
  private readonly mistTex: THREE.CanvasTexture;
  private pointerParallax = { x: 0, y: 0 };

  private rafId = 0;
  private timeoutId = 0;
  private lastTs = 0;
  private destroyed = false;
  private timers: number[] = [];

  private width = 800;
  private height = 600;
  private ambientTime = 0;
  private shakeTime = 0;
  private shakeIntensity = 0;
  private hitStopTimer = 0;

  // Game config & profiles
  private state: GameState = 'TITLE_MENU';
  private mode: GameMode = 'duel';
  private difficulty: Difficulty = 'medium';
  private playerProfile: PlayerProfile = { name: 'SHOHRUH', number: 10, kitId: 'emerald' };
  private guestProfile: PlayerProfile = { name: 'RAQIB', number: 9, kitId: 'crimson' };
  private activeStrikerProfile: PlayerProfile = { name: 'SHOHRUH', number: 10, kitId: 'emerald' };
  private activeKeeperProfile: PlayerProfile = { name: 'RAQIB', number: 1, kitId: 'amber' };

  // Scoreboard & state
  private role: TurnRole = 'attack';
  private round = 1;
  private isSuddenDeath = false;
  private playerGoals = 0;
  private botGoals = 0;
  private score = 0;
  private streak = 0;
  private bestStreakInMatch = 0;
  private lives = STREAK_LIVES;
  private playerKicks: KickOutcome[] = [];
  private botKicks: KickOutcome[] = [];
  private kickHistory: KickRecord[] = [];
  private kickCounter = 0;
  private banner: OutcomeBanner | null = null;
  private bannerCounter = 0;
  private lastSpeedKmh: number | null = null;

  private prevBestDuel = 0;
  private prevBestStreak = 0;

  // Local 2P state
  private localStrikerSlot: 0 | 1 = 0;
  private localTurnStep: 'keeper_secret' | 'striker_kick' | 'animating' = 'keeper_secret';
  private localSecretDive: DivePayload | null = null;

  // Online mode state
  private onlineLocked = false;
  private onlineWaitingPrompt: string | null = null;
  private pendingOnlineResolution: PvPTurnResolution | null = null;
  private onlineIsLocalPlayerStriker = true;
  private onlineLeftName = 'SIZ';
  private onlineRightName = 'RAQIB';

  // Turn phase
  private phase:
    | 'idle'
    | 'runup'
    | 'flight'
    | 'resolved'
    | 'defend_wait'
    | 'defend_runup'
    | 'online_wait' = 'idle';
  private phaseTimer = 0;
  private defendTimerMax = 3.2;
  private defendHintZone: 'left' | 'center' | 'right' | null = null;
  private pendingBotShot: ShotPlan | null = null;
  private currentShot: ShotPlan | null = null;
  private flightOutcomeResolved = false;
  private kickStyle: KickStyle = 'normal';

  // Outcome animation mode after shot resolves
  private lastOutcomeType: 'goal' | 'corner_goal' | 'saved' | 'post' | 'miss' | 'keeper_save' | 'opponent_goal' | null = null;
  private celebrationVariant: 'slide' | 'jump' = 'slide';
  private lastGoalImpactX = 0;
  private lastPostHitType: PostHitType | null = null;
  private slideSfxPlayed = false;
  private pendingNetImpact: { strength: number; triggered: boolean } | null = null;
  private keeperTargetX = 0;
  private keeperTargetY = 0.4;
  private keeperStartX = 0;
  private keeperDiveProgress = 0;
  private keeperDiving = false;
  private keeperLandedDustSpawned = false;

  // Free ball physics after goal/save/post
  private ballPos = new THREE.Vector3(0, BALL_RADIUS, PENALTY_SPOT_Z);
  private ballVel = new THREE.Vector3();
  private ballFreePhysics = false;

  // Input / aiming & gesture-based feints
  private isDragging = false;
  private dragStartTime = 0;
  private lastMoveTs = 0;
  private stutterCharged = false;
  private midRunupStutterUsed = false;
  private dragOrigin = { x: 0, y: 0 };
  private dragCurrent = { x: 0, y: 0 };
  private dragPoints: { x: number; y: number }[] = [];
  private aimPreview: ShotPlan | null = null;
  private hoveredGoalPoint: { x: number; y: number } | null = null;
  private hoveredDiveZone: number | null = null;
  private keyboardAim = { x: 0, y: 0.54 };
  private showKeyboardAim = false;

  // Subtle micro-particle geometries (zero chunky Lego blocks)
  private readonly sphereParticleGeo = new THREE.SphereGeometry(0.018, 5, 5);
  private readonly confettiGeo = new THREE.PlaneGeometry(0.025, 0.018);
  private readonly grassBladeGeo = new THREE.PlaneGeometry(0.028, 0.02);

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    // Detect software WebGL (SwiftShader/llvmpipe) to optimize rendering cost safely
    this.isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const gpu = String(probe.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    // Night stadium scene + subtle horizon atmospheric haze
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060f16);
    this.scene.fog = new THREE.FogExp2(0x08131d, 0.0082);

    // Procedural RoomEnvironment for crisp PBR metallic sheen on goalposts, cleats & ball
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envTex = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTex;

    // Telephoto EA FC / real broadcast penalty camera (tight FOV makes goal loom huge & close)
    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 200);
    this.camera.position.set(0.42, 1.98, 16.5);
    this.camera.lookAt(_camCurrentLook);

    // 3-Point Floodlight Lighting Rig (warm dramatic stadium key + cool night sky fill + crisp rim)
    const hemiLight = new THREE.HemisphereLight(0x88b4e8, 0x0f2d18, 0.62);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffeed0, 2.65);
    keyLight.position.set(14, 24, 18);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 4;
    keyLight.shadow.camera.far = 64;
    const d = 16;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x8cc2ff, 0.78);
    fillLight.position.set(-16, 12, 12);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffebb8, 1.85);
    rimLight.position.set(0, 14, -18);
    this.scene.add(rimLight);

    // 3D Stadium & Deformable Goal
    this.stadium = new Stadium3D(maxAnisotropy);
    this.scene.add(this.stadium.group);

    // Articulated 3D Striker & Goalkeeper
    this.strikerRig = new PlayerRig(false, maxAnisotropy);
    this.strikerRig.applyProfile(this.activeStrikerProfile);
    this.strikerRig.setNameTagVisible(false); // Real jersey back name shines right behind camera!
    this.strikerRig.root.position.set(-0.75, 0, PENALTY_SPOT_Z + 2.4);
    this.scene.add(this.strikerRig.root);

    this.keeperRig = new PlayerRig(true, maxAnisotropy);
    this.keeperRig.applyProfile(this.activeKeeperProfile);
    this.keeperRig.root.position.set(0, 0, 0.16);
    this.keeperRig.root.rotation.y = Math.PI; // Faces striker at +Z!
    this.scene.add(this.keeperRig.root);

    // High-resolution 3D thermally-bonded match ball with dimpled bump relief
    const ballTex = createBallTexture(maxAnisotropy);
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 32, 24),
      new THREE.MeshPhysicalMaterial({
        map: ballTex.map,
        bumpMap: ballTex.bumpMap,
        bumpScale: 0.015,
        roughness: 0.3,
        metalness: 0.04,
        clearcoat: 0.48,
        clearcoatRoughness: 0.24,
      })
    );
    this.ballMesh.castShadow = true;
    this.ballMesh.position.copy(this.ballPos);
    this.scene.add(this.ballMesh);

    this.ballShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.62),
      new THREE.MeshBasicMaterial({
        map: createRadialShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.6,
      })
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.set(0, 0.025, PENALTY_SPOT_Z);
    this.scene.add(this.ballShadow);

    // Subtle broadcast dotted trajectory preview, smooth drawn curve line & hairline reticle
    const linePts = new Float32Array(32 * 3);
    this.aimLineGeo = new THREE.BufferGeometry();
    this.aimLineGeo.setAttribute('position', new THREE.BufferAttribute(linePts, 3));
    this.aimLineMat = new THREE.LineBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
    });
    this.aimLine = new THREE.Line(this.aimLineGeo, this.aimLineMat);
    this.aimLine.visible = false;
    this.aimLine.renderOrder = 15;
    this.scene.add(this.aimLine);

    const dotGeo = new THREE.SphereGeometry(0.038, 8, 8);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        depthTest: false,
      });
      const dot = new THREE.Mesh(dotGeo, mat);
      dot.visible = false;
      dot.renderOrder = 16;
      this.aimDots.push(dot);
      this.scene.add(dot);
    }

    this.reticleMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.225, 36),
      new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
        depthTest: false,
      })
    );
    this.reticleMesh.visible = false;
    this.reticleMesh.renderOrder = 17;
    this.scene.add(this.reticleMesh);

    this.reticleInnerMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.052, 0.082, 24),
      new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        depthTest: false,
      })
    );
    this.reticleInnerMesh.visible = false;
    this.reticleInnerMesh.renderOrder = 18;
    this.scene.add(this.reticleInnerMesh);

    // EA FC 26 diegetic composure ring flat on the turf beneath the football
    this.ballRingGroup.position.set(0, 0.032, PENALTY_SPOT_Z);
    this.ballRingGroup.rotation.x = -Math.PI / 2;
    this.ballRingOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.495, 48),
      new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      })
    );
    this.ballRingInner = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.285, 48),
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      })
    );
    this.ballRingGroup.add(this.ballRingOuter, this.ballRingInner);
    const tickGeo = new THREE.PlaneGeometry(0.11, 0.022);
    for (let i = 0; i < 4; i++) {
      const tick = new THREE.Mesh(
        tickGeo,
        new THREE.MeshBasicMaterial({
          color: 0xf8fafc,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        })
      );
      const ang = (i * Math.PI) / 2;
      tick.position.set(Math.cos(ang) * 0.535, Math.sin(ang) * 0.535, 0.002);
      tick.rotation.z = ang;
      this.ballRingTicks.push(tick);
      this.ballRingGroup.add(tick);
    }
    this.ballRingGroup.visible = false;
    this.scene.add(this.ballRingGroup);

    // Ultra-subtle high-speed aerodynamic blur streak (zero cartoon bubbles)
    const trailGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.72, 8, 8);
    for (let i = 0; i < 8; i++) {
      const tm = new THREE.Mesh(
        trailGeo,
        new THREE.MeshBasicMaterial({
          color: 0xf1f5f9,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        })
      );
      tm.visible = false;
      this.trailMeshes.push(tm);
      this.scene.add(tm);
    }

    this.scene.add(this.particleGroup);

    // Subtle 3D drifting night-mist / floodlight drizzle particles for genuine camera parallax depth
    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = 32;
    mistCanvas.height = 32;
    const mCtx = mistCanvas.getContext('2d')!;
    const mg = mCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
    mg.addColorStop(0, 'rgba(232, 244, 255, 0.85)');
    mg.addColorStop(0.5, 'rgba(215, 235, 255, 0.25)');
    mg.addColorStop(1, 'rgba(215, 235, 255, 0)');
    mCtx.fillStyle = mg;
    mCtx.fillRect(0, 0, 32, 32);
    this.mistTex = new THREE.CanvasTexture(mistCanvas);

    const mistCount = 240;
    this.mistPositions = new Float32Array(mistCount * 3);
    for (let i = 0; i < mistCount; i++) {
      this.mistPositions[i * 3] = (Math.random() - 0.5) * 30;
      this.mistPositions[i * 3 + 1] = Math.random() * 10.5;
      this.mistPositions[i * 3 + 2] = -3.5 + Math.random() * 25;
    }
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(this.mistPositions, 3));
    const mistMat = new THREE.PointsMaterial({
      map: this.mistTex,
      color: 0xe6f2ff,
      size: 0.14,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mistPoints = new THREE.Points(mistGeo, mistMat);
    this.scene.add(this.mistPoints);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Attach WebGL context loss guard
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    this.resetActors();
    this.lastTs = performance.now();
    this.scheduleNextFrame();
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.width = width;
    this.height = height;
    const aspect = width / height;
    this.camera.aspect = aspect;
    // Dynamically solve telephoto vertical FOV so the full 7.32m goal (+margin) fills width cleanly on phones & desktops!
    const distAtGoal = aspect < 0.95 ? 18.2 : 17.6;
    const neededHalfW = 4.6; // 7.32m / 2 + comfortable margin for posts/dives
    const hHalfAngle = Math.atan(neededHalfW / distAtGoal);
    const minVerticalFov = (2 * Math.atan(Math.tan(hHalfAngle) / aspect) * 180) / Math.PI;
    this.camera.fov = Math.max(34, Math.min(62, minVerticalFov));
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  public setProfiles(playerProfile: PlayerProfile, guestProfile: PlayerProfile): void {
    this.playerProfile = { ...playerProfile };
    this.guestProfile = { ...guestProfile };
    if (this.state === 'TITLE_MENU') {
      this.activeStrikerProfile = { ...playerProfile };
      this.activeKeeperProfile = {
        ...guestProfile,
        number: 1,
        kitId: guestProfile.kitId === playerProfile.kitId ? 'amber' : guestProfile.kitId,
      };
      this.strikerRig.applyProfile(this.activeStrikerProfile);
      this.keeperRig.applyProfile(this.activeKeeperProfile);
      this.stadium.updateLedNames(this.activeStrikerProfile.name, this.activeKeeperProfile.name);
    }
  }

  public startMatch(opts: PenaltyEngineOptions): void {
    this.clearTimers();
    this.mode = opts.mode;
    this.difficulty = opts.difficulty;
    this.playerProfile = { ...opts.playerProfile };
    this.guestProfile = { ...opts.guestProfile };
    this.prevBestDuel = opts.bestDuelPoints;
    this.prevBestStreak = opts.bestStreak;

    this.state = 'PLAYING';
    this.role = 'attack';
    this.round = 1;
    this.isSuddenDeath = false;
    this.playerGoals = 0;
    this.botGoals = 0;
    this.score = 0;
    this.streak = 0;
    this.bestStreakInMatch = 0;
    this.lives = STREAK_LIVES;
    this.playerKicks = [];
    this.botKicks = [];
    this.kickHistory = [];
    this.kickCounter = 0;
    this.banner = null;
    this.lastSpeedKmh = null;
    this.lastOutcomeType = null;
    this.onlineLocked = false;
    this.onlineWaitingPrompt = null;
    this.pendingOnlineResolution = null;
    this.clearParticles();

    soundEngine.unlock();
    soundEngine.setCrowdMood('calm');
    soundEngine.playWhistle(false);

    if (this.mode === 'local2p') {
      this.prepareLocal2PTurn(0, 'keeper_secret');
    } else {
      this.prepareTurn('attack');
    }
    this.emitHud();
  }

  public syncOnlineTurn(params: {
    round: number;
    isSuddenDeath: boolean;
    strikerProfile: PlayerProfile;
    keeperProfile: PlayerProfile;
    isMyTurnToKick: boolean;
    shotLocked: boolean;
    diveLocked: boolean;
    leftName: string;
    rightName: string;
    playerGoals: number;
    botGoals: number;
    score: number;
    playerKicks: KickOutcome[];
    botKicks: KickOutcome[];
    turnDeadlineMs: number | null;
  }): void {
    this.mode = 'online';
    this.state = 'PLAYING';
    this.round = params.round;
    this.isSuddenDeath = params.isSuddenDeath;
    this.activeStrikerProfile = { ...params.strikerProfile };
    this.activeKeeperProfile = { ...params.keeperProfile };
    this.strikerRig.applyProfile(this.activeStrikerProfile);
    this.keeperRig.applyProfile(this.activeKeeperProfile);
    this.stadium.updateLedNames(params.leftName, params.rightName);

    this.onlineIsLocalPlayerStriker = params.isMyTurnToKick;
    this.role = params.isMyTurnToKick ? 'attack' : 'defend';
    this.onlineLeftName = params.leftName;
    this.onlineRightName = params.rightName;
    this.playerGoals = params.playerGoals;
    this.botGoals = params.botGoals;
    this.score = params.score;
    this.playerKicks = [...params.playerKicks];
    this.botKicks = [...params.botKicks];

    const myLocked = params.isMyTurnToKick ? params.shotLocked : params.diveLocked;
    this.onlineLocked = myLocked;

    if (this.phase === 'flight' || this.phase === 'runup' || this.phase === 'resolved') {
      this.emitHud();
      return;
    }

    if (myLocked) {
      this.phase = 'online_wait';
      this.onlineWaitingPrompt = params.isMyTurnToKick
        ? `${params.keeperProfile.name} sakrashi kutilmoqda...`
        : `${params.strikerProfile.name} zarbasi kutilmoqda...`;
    } else {
      this.onlineWaitingPrompt = null;
      this.pendingOnlineResolution = null;
      this.lastOutcomeType = null;
      this.resetActors();
      if (params.isMyTurnToKick) {
        this.phase = 'idle';
      } else {
        this.phase = 'defend_wait';
        this.phaseTimer = 0;
        this.defendTimerMax = 18;
      }
    }
    this.emitHud();
  }

  public playOnlineResolution(
    resolution: PvPTurnResolution,
    strikerProfile: PlayerProfile,
    keeperProfile: PlayerProfile
  ): void {
    this.clearTimers();
    this.pendingOnlineResolution = resolution;
    this.activeStrikerProfile = { ...strikerProfile };
    this.activeKeeperProfile = { ...keeperProfile };
    this.strikerRig.applyProfile(strikerProfile);
    this.keeperRig.applyProfile(keeperProfile);
    this.onlineLocked = true;
    this.onlineWaitingPrompt = null;
    this.isDragging = false;
    this.aimPreview = null;
    this.flightOutcomeResolved = false;
    this.lastOutcomeType = null;
    this.resetActors();

    const s = resolution.shot;
    const style: KickStyle = s.style === 'stutter' || s.style === 'panenka' ? s.style : 'normal';
    this.currentShot = {
      targetX: s.targetX,
      targetY: s.targetY,
      curve: style === 'panenka' ? 0 : s.curve,
      power: style === 'panenka' ? 0.48 : s.power,
      speedKmh: s.speedKmh,
      duration: style === 'panenka' ? 0.94 : style === 'stutter' ? 0.64 - s.power * 0.18 : 0.62 - s.power * 0.2,
      fromOpponent: !this.onlineIsLocalPlayerStriker,
      style,
    };
    this.lastSpeedKmh = s.speedKmh;
    this.keeperTargetX = resolution.dive.x;
    this.keeperTargetY = resolution.dive.y;
    this.phase = 'runup';
    this.phaseTimer = 0;
    soundEngine.setCrowdMood('tense');
    this.emitHud();
  }

  public returnToMenu(): void {
    this.clearTimers();
    this.state = 'TITLE_MENU';
    this.phase = 'idle';
    this.banner = null;
    this.lastOutcomeType = null;
    this.isDragging = false;
    this.aimPreview = null;
    this.onlineLocked = false;
    this.onlineWaitingPrompt = null;
    this.pendingOnlineResolution = null;
    this.activeStrikerProfile = { ...this.playerProfile };
    this.activeKeeperProfile = {
      ...this.guestProfile,
      number: 1,
      kitId: this.guestProfile.kitId === this.playerProfile.kitId ? 'amber' : this.guestProfile.kitId,
    };
    this.strikerRig.applyProfile(this.activeStrikerProfile);
    this.keeperRig.applyProfile(this.activeKeeperProfile);
    this.stadium.updateLedNames(this.activeStrikerProfile.name, this.activeKeeperProfile.name);
    this.resetActors();
    this.emitHud();
  }

  public updateDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
  }

  public updateMode(mode: GameMode): void {
    this.mode = mode;
    if (this.state === 'TITLE_MENU') this.emitHud();
  }

  private clearTimers(): void {
    for (const id of this.timers) window.clearTimeout(id);
    this.timers = [];
  }

  private schedule(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      if (this.destroyed) return;
      fn();
    }, ms);
    this.timers.push(id);
  }

  private prepareLocal2PTurn(strikerSlot: 0 | 1, step: 'keeper_secret' | 'striker_kick'): void {
    this.localStrikerSlot = strikerSlot;
    this.localTurnStep = step;
    this.currentShot = null;
    this.flightOutcomeResolved = false;
    this.lastOutcomeType = null;
    this.isDragging = false;
    this.aimPreview = null;
    this.resetActors();

    const sProf = strikerSlot === 0 ? this.playerProfile : this.guestProfile;
    const rawK = strikerSlot === 0 ? this.guestProfile : this.playerProfile;
    this.activeStrikerProfile = { ...sProf };
    this.activeKeeperProfile = {
      ...rawK,
      kitId: rawK.kitId === sProf.kitId ? 'amber' : rawK.kitId,
    };
    this.strikerRig.applyProfile(this.activeStrikerProfile);
    this.keeperRig.applyProfile(this.activeKeeperProfile);
    this.stadium.updateLedNames(this.playerProfile.name, this.guestProfile.name);

    if (step === 'keeper_secret') {
      this.role = 'defend';
      this.phase = 'defend_wait';
      this.phaseTimer = 0;
      this.defendTimerMax = 999;
      this.localSecretDive = null;
    } else {
      this.role = 'attack';
      this.phase = 'idle';
    }
    this.emitHud();
  }

  private prepareTurn(role: TurnRole): void {
    this.role = role;
    this.currentShot = null;
    this.flightOutcomeResolved = false;
    this.lastOutcomeType = null;
    this.isDragging = false;
    this.aimPreview = null;
    this.hoveredDiveZone = null;
    this.hoveredGoalPoint = null;
    this.resetActors();

    const safeBotKit = this.playerProfile.kitId === 'crimson' ? 'blue' : 'crimson';
    const safeKeeperKit = this.playerProfile.kitId === 'amber' ? 'blue' : 'amber';

    if (role === 'attack') {
      this.phase = 'idle';
      this.activeStrikerProfile = { ...this.playerProfile };
      this.activeKeeperProfile = {
        name: this.mode === 'duel' ? this.guestProfile.name : 'DARVOZABON',
        number: 1,
        kitId: safeKeeperKit,
      };
      this.defendHintZone = null;
      this.pendingBotShot = null;
    } else {
      this.phase = 'defend_wait';
      this.phaseTimer = 0;
      this.activeStrikerProfile = {
        name: this.guestProfile.name,
        number: this.guestProfile.number,
        kitId: safeBotKit,
      };
      this.activeKeeperProfile = {
        name: this.playerProfile.name,
        number: this.playerProfile.number,
        kitId: this.playerProfile.kitId === safeBotKit ? 'emerald' : this.playerProfile.kitId,
      };
      const botShot = this.createBotShot();
      this.pendingBotShot = botShot;
      this.defendHintZone =
        botShot.targetX < -0.28 ? 'left' : botShot.targetX > 0.28 ? 'right' : 'center';
      this.defendTimerMax = this.difficulty === 'easy' ? 3.5 : this.difficulty === 'medium' ? 2.9 : 2.35;
    }

    this.strikerRig.applyProfile(this.activeStrikerProfile);
    this.keeperRig.applyProfile(this.activeKeeperProfile);
    this.stadium.updateLedNames(this.playerProfile.name, this.guestProfile.name);
    this.emitHud();
  }

  private resetActors(): void {
    this.kickStyle = 'normal';
    this.stutterCharged = false;
    this.midRunupStutterUsed = false;
    this.lastPostHitType = null;
    this.slideSfxPlayed = false;
    if (this.state === 'PLAYING') {
      soundEngine.setCrowdMood('calm');
    } else {
      soundEngine.setCrowdMood('quiet');
    }
    this.ballPos.set(0, BALL_RADIUS, PENALTY_SPOT_Z);
    this.ballVel.set(0, 0, 0);
    this.ballFreePhysics = false;
    this.pendingNetImpact = null;
    this.ballMesh.position.copy(this.ballPos);
    this.ballMesh.rotation.set(0, 0, 0);
    this.ballShadow.position.set(0, 0.025, PENALTY_SPOT_Z);
    this.trailHistory.length = 0;
    for (const tm of this.trailMeshes) tm.visible = false;

    this.strikerRig.root.position.set(-1.02, 0, PENALTY_SPOT_Z + 1.85);
    this.strikerRig.root.rotation.set(0, -0.28, 0);
    this.strikerRig.resetPose();
    this.strikerRig.setNameTagVisible(false);

    this.keeperRig.root.position.set(0, 0, 0.16);
    this.keeperRig.root.rotation.set(0, Math.PI, 0);
    this.keeperRig.resetPose();
    this.keeperRig.setNameTagVisible(true);

    this.keeperDiving = false;
    this.keeperDiveProgress = 0;
    this.keeperLandedDustSpawned = false;
    this.hideAimVisuals();
  }

  private getDefendHintText(): string | null {
    if (this.mode === 'local2p' && this.localTurnStep === 'keeper_secret') {
      return `${this.activeKeeperProfile.name}: yashirincha burchakni tanlang`;
    }
    if (this.mode === 'online' && this.role === 'defend') {
      return this.onlineLocked
        ? this.onlineWaitingPrompt
        : `${this.activeStrikerProfile.name} tepadi — qayerga sakraysiz?`;
    }
    if (this.role !== 'defend' || this.phase !== 'defend_wait' || !this.defendHintZone) {
      return null;
    }
    if (this.difficulty === 'hard') return 'Qaysi burchakka sakraysiz?';
    if (this.defendHintZone === 'left') return 'Hujumchi chap burchakka qarayapti';
    if (this.defendHintZone === 'right') return 'Hujumchi o‘ng burchakka qarayapti';
    return 'Markazga kuchli zarba kutilmoqda';
  }

  private getTurnPromptText(): string | null {
    if (this.phase === 'online_wait') return this.onlineWaitingPrompt;
    if (this.mode === 'local2p') {
      return this.localTurnStep === 'keeper_secret'
        ? this.getDefendHintText()
        : `${this.activeStrikerProfile.name}: to‘pdan darvozaga chiziq chizing`;
    }
    if (this.mode === 'online') {
      if (this.onlineLocked) return this.onlineWaitingPrompt;
      return this.role === 'defend'
        ? `${this.activeKeeperProfile.name}: darvozada burchakni tanlang`
        : `${this.activeStrikerProfile.name}: chiziq chizib zarba bering`;
    }
    if (this.role === 'defend') return this.getDefendHintText();
    if (this.stutterCharged) return 'Chalg‘itish tayyor — qo‘yib yuboring!';
    if (this.isDragging && this.kickStyle === 'panenka') return 'Panenka — ohista markazga oshirib tashlash';
    return 'Chizing: zarba · Ushlab turing: chalg‘itish · Markazga sekin: panenka';
  }

  private emitHud(): void {
    const awaitingInput =
      this.state === 'PLAYING' &&
      ((this.role === 'attack' && this.phase === 'idle') ||
        (this.role === 'defend' && this.phase === 'defend_wait'));

    this.callbacks.onHudUpdate({
      state: this.state,
      mode: this.mode,
      role: this.role,
      round: this.round,
      maxRounds: DUEL_ROUNDS,
      isSuddenDeath: this.isSuddenDeath,
      playerGoals: this.playerGoals,
      botGoals: this.botGoals,
      score: this.score,
      streak: this.streak,
      lives: this.lives,
      maxLives: STREAK_LIVES,
      playerKicks: [...this.playerKicks],
      botKicks: [...this.botKicks],
      awaitingInput,
      defendHint: this.getDefendHintText(),
      banner: this.banner,
      lastSpeedKmh: this.lastSpeedKmh,
      strikerProfile: { ...this.activeStrikerProfile },
      keeperProfile: { ...this.activeKeeperProfile },
      leftName: this.mode === 'online' ? this.onlineLeftName : this.playerProfile.name,
      rightName: this.mode === 'online' ? this.onlineRightName : this.guestProfile.name,
      turnPrompt: this.getTurnPromptText(),
      kickStyle: this.kickStyle,
      isDrawing: this.isDragging && this.role === 'attack' && this.phase === 'idle',
    });
  }

  private showBanner(
    title: string,
    subtitle: string,
    tone: OutcomeBanner['tone'],
    commentary?: string
  ): void {
    this.bannerCounter += 1;
    this.banner = { id: this.bannerCounter, title, subtitle, commentary, tone };
    this.emitHud();
  }

  // -------------------- 3D RAYCASTING & INPUT --------------------

  private raycastGoalPlane(clientX: number, clientY: number): { nx: number; ny: number; inside: boolean } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.camera);
    const hit = _raycaster.ray.intersectPlane(_goalPlane, _hitPoint);
    if (!hit) return null;
    const nx = hit.x / GOAL_HALF_W;
    const ny = hit.y / GOAL_HEIGHT;
    const inside = Math.abs(nx) <= 1.18 && ny >= 0 && ny <= 1.25;
    return { nx: Math.max(-1.26, Math.min(1.26, nx)), ny: Math.max(0.05, Math.min(1.22, ny)), inside };
  }

  private getDiveZoneFromNormalized(nx: number, ny: number): { index: number; x: number; y: number } {
    if (nx < -0.35) {
      return ny > 0.48 ? { index: 0, x: -0.78, y: 0.74 } : { index: 1, x: -0.76, y: 0.24 };
    }
    if (nx > 0.35) {
      return ny > 0.48 ? { index: 3, x: 0.78, y: 0.74 } : { index: 4, x: 0.76, y: 0.24 };
    }
    return { index: 2, x: 0, y: 0.48 };
  }

  public handlePointerDown(clientX: number, clientY: number): void {
    if (this.state !== 'PLAYING') return;
    soundEngine.unlock();

    if (this.role === 'defend' && this.phase === 'defend_wait') {
      const hit = this.raycastGoalPlane(clientX, clientY);
      if (hit && hit.inside) {
        const z = this.getDiveZoneFromNormalized(hit.nx, hit.ny);
        this.triggerPlayerDive(z.x, z.y);
        return;
      }
      this.isDragging = true;
      this.dragOrigin = { x: clientX, y: clientY };
      this.dragCurrent = { x: clientX, y: clientY };
      return;
    }

    if (this.role === 'attack' && this.phase === 'runup' && this.mode !== 'online') {
      // Bonus real-time control: tap mid-run-up to execute an instant stutter-step fake!
      if (
        this.currentShot &&
        !this.currentShot.fromOpponent &&
        this.currentShot.style === 'normal' &&
        !this.midRunupStutterUsed &&
        this.phaseTimer < 0.28
      ) {
        this.midRunupStutterUsed = true;
        this.currentShot.style = 'stutter';
        this.currentShot.power = Math.max(0.48, this.currentShot.power * 0.91);
        this.currentShot.duration = 0.64 - this.currentShot.power * 0.18;
        this.currentShot.speedKmh = Math.round(74 + this.currentShot.power * 42 + Math.abs(this.currentShot.curve) * 6);
        this.lastSpeedKmh = this.currentShot.speedKmh;
        soundEngine.playFeintTick();
        triggerHaptic('tap');
        // Bot keeper has a fair chance to hesitate/shift when fooled mid-stride
        if (this.mode !== 'local2p' && Math.random() < (this.difficulty === 'easy' ? 0.55 : this.difficulty === 'medium' ? 0.38 : 0.24)) {
          this.keeperTargetX = this.currentShot.targetX >= 0 ? -0.74 : 0.74;
          this.keeperTargetY = Math.random() < 0.5 ? 0.26 : 0.72;
        }
      }
      return;
    }

    if (this.role === 'attack' && this.phase === 'idle') {
      // Draw-to-shoot: always start drawing a custom curved shot path (no instant single-click firing!)
      this.showKeyboardAim = false;
      this.isDragging = true;
      this.dragStartTime = performance.now();
      this.lastMoveTs = this.dragStartTime;
      this.stutterCharged = false;
      this.kickStyle = 'normal';
      this.dragOrigin = { x: clientX, y: clientY };
      this.dragCurrent = { x: clientX, y: clientY };
      this.dragPoints = [{ x: clientX, y: clientY }];
      this.aimPreview = null;
      this.emitHud();
    }
  }

  public handlePointerMove(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.pointerParallax.x = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1));
      this.pointerParallax.y = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height) * 2 - 1));
    }
    if (this.state !== 'PLAYING') {
      this.hoveredGoalPoint = null;
      this.hoveredDiveZone = null;
      return;
    }

    if (this.role === 'defend' && this.phase === 'defend_wait') {
      const hit = this.raycastGoalPlane(clientX, clientY);
      this.hoveredDiveZone = hit && hit.inside ? this.getDiveZoneFromNormalized(hit.nx, hit.ny).index : null;
      if (this.isDragging) this.dragCurrent = { x: clientX, y: clientY };
      return;
    }

    if (this.role === 'attack' && this.phase === 'idle') {
      if (this.isDragging) {
        const moveDist = Math.hypot(clientX - this.dragCurrent.x, clientY - this.dragCurrent.y);
        if (moveDist > 4.5) {
          this.lastMoveTs = performance.now();
        }
        this.dragCurrent = { x: clientX, y: clientY };
        const last = this.dragPoints[this.dragPoints.length - 1];
        if (!last || Math.hypot(clientX - last.x, clientY - last.y) > 6) {
          this.dragPoints.push({ x: clientX, y: clientY });
        }
        this.aimPreview = this.computeShotFromDrag();
      } else {
        const hit = this.raycastGoalPlane(clientX, clientY);
        this.hoveredGoalPoint = hit && hit.inside ? { x: hit.nx, y: hit.ny } : null;
      }
    }
  }

  public handlePointerUp(): void {
    if (!this.isDragging) return;
    this.isDragging = false;

    if (this.role === 'defend' && this.phase === 'defend_wait') {
      const dx = this.dragCurrent.x - this.dragOrigin.x;
      const dy = this.dragCurrent.y - this.dragOrigin.y;
      if (Math.hypot(dx, dy) > 22) {
        const nx = dx < -24 ? -0.78 : dx > 24 ? 0.78 : 0;
        const ny = dy < -28 ? 0.72 : 0.25;
        this.triggerPlayerDive(nx, ny);
      }
      return;
    }

    if (this.role === 'attack' && this.phase === 'idle') {
      const shot = this.computeShotFromDrag();
      this.stutterCharged = false;
      this.kickStyle = 'normal';
      this.aimPreview = null;
      this.dragPoints = [];
      this.hideAimVisuals();
      if (shot) this.launchShot(shot);
      else this.emitHud();
    }
  }

  public handleKeyDown(key: string): void {
    if (this.state !== 'PLAYING') return;
    soundEngine.unlock();

    if (this.role === 'defend' && this.phase === 'defend_wait') {
      if (key === 'ArrowLeft' || key === 'a' || key === 'A') this.triggerPlayerDive(-0.78, 0.35);
      else if (key === 'ArrowRight' || key === 'd' || key === 'D') this.triggerPlayerDive(0.78, 0.35);
      else if (key === 'ArrowUp' || key === 'w' || key === 'W' || key === ' ') this.triggerPlayerDive(0, 0.52);
      return;
    }

    if (this.role === 'attack' && this.phase === 'idle') {
      if (key === 'ArrowLeft' || key === 'a' || key === 'A') {
        this.showKeyboardAim = true;
        this.keyboardAim.x = Math.max(-0.94, this.keyboardAim.x - 0.22);
      } else if (key === 'ArrowRight' || key === 'd' || key === 'D') {
        this.showKeyboardAim = true;
        this.keyboardAim.x = Math.min(0.94, this.keyboardAim.x + 0.22);
      } else if (key === 'ArrowUp' || key === 'w' || key === 'W') {
        this.showKeyboardAim = true;
        this.keyboardAim.y = Math.min(0.95, this.keyboardAim.y + 0.16);
      } else if (key === 'ArrowDown' || key === 's' || key === 'S') {
        this.showKeyboardAim = true;
        this.keyboardAim.y = Math.max(0.12, this.keyboardAim.y - 0.16);
      } else if (key === ' ' || key === 'Enter') {
        const power = 0.82 + this.keyboardAim.y * 0.15;
        this.showKeyboardAim = false;
        this.launchShot(this.buildShotPlan(this.keyboardAim.x, this.keyboardAim.y, -this.keyboardAim.x * 0.22, power, false));
      }
    }
  }

  private computeShotFromDrag(): ShotPlan | null {
    const dx = this.dragCurrent.x - this.dragOrigin.x;
    const upDist = this.dragOrigin.y - this.dragCurrent.y;
    const dist = Math.hypot(dx, upDist);
    if (dist < 28 || upDist < 16) return null;

    const elapsedSec = Math.max(0.08, (performance.now() - this.dragStartTime) / 1000);
    const swipeSpeed = dist / elapsedSec;
    const maxSwipe = Math.min(this.height * 0.44, 300);

    // Natural shot power blended from drawn length + flick speed
    const distPower = Math.min(1.0, Math.max(0.5, dist / maxSwipe));
    const speedPower = Math.min(1.0, Math.max(0.52, swipeSpeed / 950));
    const power = Math.min(1.0, Math.max(0.52, distPower * 0.58 + speedPower * 0.42));

    // Exact signed bow/curve perpendicular to the chord (start -> end) of the drawn line
    let maxDev = 0;
    if (this.dragPoints.length >= 3) {
      const chordX = this.dragCurrent.x - this.dragOrigin.x;
      const chordY = this.dragCurrent.y - this.dragOrigin.y;
      const chordLen = Math.max(1, Math.hypot(chordX, chordY));
      for (let i = 1; i < this.dragPoints.length - 1; i++) {
        const pt = this.dragPoints[i];
        const signed =
          (chordY * (pt.x - this.dragOrigin.x) - chordX * (pt.y - this.dragOrigin.y)) / chordLen;
        if (Math.abs(signed) > Math.abs(maxDev)) maxDev = signed;
      }
    }
    // Realistic football curve authority (toned down from sci-fi boomerang to authentic Magnus curl)
    const curve = Math.max(-0.42, Math.min(0.42, -maxDev / 128));

    // Project where the user finishes drawing directly onto the 3D goal plane!
    const endHit = this.raycastGoalPlane(this.dragCurrent.x, this.dragCurrent.y);
    let targetX: number;
    let targetY: number;

    if (endHit && Math.abs(endHit.nx) <= 1.24 && endHit.ny >= 0.04 && endHit.ny <= 1.2 && upDist > 26) {
      targetX = endHit.nx;
      targetY = endHit.ny;
    } else {
      const angle = Math.atan2(dx, Math.max(18, upDist));
      targetX = Math.tan(Math.max(-0.85, Math.min(0.85, angle))) * 1.05;
      targetY = Math.min(1.12, Math.max(0.1, (upDist / (maxSwipe * 0.85)) * 0.92));
    }

    // Natural gesture detection — zero buttons!
    // 1. Holding still briefly (>= 0.24s) at aim end charges a realistic Stutter-step fake.
    // 2. A gentle, short, slow flick aimed near the middle shapes a delicate Panenka chip.
    const isSoftCenterChip =
      !this.stutterCharged &&
      Math.abs(targetX) <= 0.3 &&
      targetY >= 0.34 &&
      dist <= Math.min(this.height * 0.3, 195) &&
      swipeSpeed < 440;

    if (isSoftCenterChip) {
      this.kickStyle = 'panenka';
      return this.buildShotPlan(
        Math.max(-0.2, Math.min(0.2, targetX * 0.5)),
        Math.max(0.56, Math.min(0.76, Math.max(0.62, targetY))),
        0,
        0.48,
        false,
        'panenka'
      );
    }

    const detectedStyle: KickStyle = this.stutterCharged ? 'stutter' : 'normal';
    this.kickStyle = detectedStyle;
    const effPower = detectedStyle === 'stutter' ? Math.max(0.48, power * 0.91) : power;
    return this.buildShotPlan(
      Math.max(-1.24, Math.min(1.24, targetX)),
      Math.max(0.06, Math.min(1.18, targetY)),
      curve,
      effPower,
      false,
      detectedStyle
    );
  }

  private sampleBallPosition(t: number, plan: ShotPlan): { x: number; y: number; z: number } {
    if (plan.style === 'panenka') {
      // Graceful floating Zidane/Pirlo chip lob straight over a diving keeper into upper-center net
      const x = THREE.MathUtils.lerp(0, plan.targetX * GOAL_HALF_W, t);
      const lobArc = Math.sin(t * Math.PI) * 1.14;
      const y = BALL_RADIUS + (plan.targetY * GOAL_HEIGHT - BALL_RADIUS) * t + lobArc;
      const z = PENALTY_SPOT_Z * (1 - t);
      return { x, y, z };
    }
    // Authentic Magnus-effect whip: leaves boot mostly straight, curls smoothly past mid-flight
    const magnus = Math.pow(t, 1.32) * Math.sin(t * Math.PI) * 1.12;
    const bend = magnus * plan.curve * 0.28;
    const x = THREE.MathUtils.lerp(0, plan.targetX * GOAL_HALF_W, t) + bend * GOAL_HALF_W;
    const peakLift = 0.36 + plan.targetY * 0.38;
    const arcY = Math.sin(t * Math.PI) * peakLift;
    const y = BALL_RADIUS + (plan.targetY * GOAL_HEIGHT - BALL_RADIUS) * t + arcY * (1 - t * 0.48);
    const z = PENALTY_SPOT_Z * (1 - t);
    return { x, y, z };
  }

  private buildShotPlan(
    targetX: number,
    targetY: number,
    curve: number,
    power: number,
    fromOpponent: boolean,
    style: KickStyle = this.kickStyle
  ): ShotPlan {
    if (style === 'panenka') {
      return {
        targetX,
        targetY,
        curve: 0,
        power: 0.48,
        speedKmh: Math.round(50 + power * 18),
        duration: 0.94,
        fromOpponent,
        style,
      };
    }
    const speedKmh = Math.round(74 + power * (style === 'stutter' ? 42 : 48) + Math.abs(curve) * 6);
    const duration = style === 'stutter' ? 0.64 - power * 0.18 : 0.62 - power * 0.2;
    return { targetX, targetY, curve, power, speedKmh, duration, fromOpponent, style };
  }

  private launchShot(plan: ShotPlan): void {
    this.hideAimVisuals();

    if (this.mode === 'online') {
      this.onlineLocked = true;
      this.phase = 'online_wait';
      this.onlineWaitingPrompt = `${this.activeKeeperProfile.name} sakrashi kutilmoqda...`;
      triggerHaptic('tap');
      soundEngine.playClick();
      this.callbacks.onOnlineShotSubmit?.({
        targetX: plan.targetX,
        targetY: plan.targetY,
        curve: plan.curve,
        power: plan.power,
        speedKmh: plan.speedKmh,
        style: plan.style,
      });
      this.emitHud();
      return;
    }

    this.currentShot = plan;
    this.lastSpeedKmh = plan.speedKmh;
    this.phase = 'runup';
    this.phaseTimer = 0;
    this.flightOutcomeResolved = false;
    soundEngine.setCrowdMood('tense');

    if (this.mode === 'local2p' && this.localSecretDive) {
      this.keeperTargetX = this.localSecretDive.x;
      this.keeperTargetY = this.localSecretDive.y;
    } else if (!plan.fromOpponent) {
      if (plan.style === 'panenka') {
        // Impatient bot keepers often dive away; calm ones stay center and catch Panenka easily!
        const fooledChance = this.difficulty === 'easy' ? 0.72 : this.difficulty === 'medium' ? 0.56 : 0.4;
        if (Math.random() < fooledChance) {
          this.keeperTargetX = Math.random() < 0.5 ? -0.76 : 0.76;
          this.keeperTargetY = Math.random() < 0.5 ? 0.26 : 0.7;
        } else {
          this.keeperTargetX = 0;
          this.keeperTargetY = 0.58;
        }
      } else {
        const baseRead = this.difficulty === 'easy' ? 0.24 : this.difficulty === 'medium' ? 0.44 : 0.62;
        const readChance = Math.max(0.12, baseRead - (plan.style === 'stutter' ? 0.14 : 0));
        if (Math.random() < readChance) {
          const err = this.difficulty === 'easy' ? 0.34 : this.difficulty === 'medium' ? 0.2 : 0.11;
          const guessX = Math.max(-0.88, Math.min(0.88, plan.targetX + (Math.random() - 0.5) * err));
          this.keeperTargetX = guessX;
          if (Math.abs(guessX) > 0.25) {
            this.keeperTargetY = plan.targetY < 0.5
              ? 0.22 + Math.random() * 0.12
              : 0.68 + Math.random() * 0.14;
          } else {
            this.keeperTargetY = Math.max(0.24, Math.min(0.76, plan.targetY + (Math.random() - 0.5) * 0.16));
          }
        } else {
          const options = [-0.78, -0.45, 0, 0.45, 0.78];
          let pickX = options[Math.floor(Math.random() * options.length)];
          if (Math.abs(pickX - plan.targetX) < 0.32 && Math.random() < 0.75) {
            pickX = plan.targetX >= 0 ? -0.74 : 0.74;
          }
          this.keeperTargetX = pickX;
          this.keeperTargetY = Math.abs(pickX) > 0.25
            ? Math.random() < 0.5 ? 0.26 : 0.72
            : 0.48;
        }
      }
    }

    this.emitHud();
  }

  private createBotShot(): ShotPlan {
    // Medium/Hard bots occasionally mix in realistic stutter-step feints or a rare Panenka!
    const roll = Math.random();
    if (this.difficulty !== 'easy' && roll < 0.09) {
      return this.buildShotPlan((Math.random() - 0.5) * 0.24, 0.64, 0, 0.48, true, 'panenka');
    }
    const style: KickStyle = this.difficulty !== 'easy' && roll < 0.26 ? 'stutter' : 'normal';
    let tx = (Math.random() * 2 - 1) * 0.88;
    let ty = 0.18 + Math.random() * 0.72;
    if (Math.abs(tx) < 0.25 && Math.random() < 0.55) {
      tx = Math.random() < 0.5 ? -0.72 : 0.72;
    }
    if (this.difficulty === 'easy' && Math.random() < 0.14) {
      tx = Math.random() < 0.5 ? -1.12 : 1.12;
    } else if (this.difficulty === 'hard') {
      tx = (Math.random() < 0.5 ? -1 : 1) * (0.58 + Math.random() * 0.34);
      ty = Math.random() < 0.5 ? 0.2 + Math.random() * 0.24 : 0.62 + Math.random() * 0.3;
    }
    const power = this.difficulty === 'easy' ? 0.64 : this.difficulty === 'medium' ? 0.8 : 0.92;
    return this.buildShotPlan(tx, ty, (Math.random() - 0.5) * 0.28, style === 'stutter' ? power * 0.9 : power, true, style);
  }

  public triggerPlayerDive(normX: number, normY: number): void {
    if (this.state !== 'PLAYING' || this.role !== 'defend' || this.phase !== 'defend_wait') {
      return;
    }
    triggerHaptic('tap');
    soundEngine.playClick();

    if (this.mode === 'online') {
      this.onlineLocked = true;
      this.phase = 'online_wait';
      this.onlineWaitingPrompt = `${this.activeStrikerProfile.name} zarbasi kutilmoqda...`;
      this.hoveredDiveZone = null;
      this.callbacks.onOnlineDiveSubmit?.({ x: normX, y: normY });
      this.emitHud();
      return;
    }

    if (this.mode === 'local2p' && this.localTurnStep === 'keeper_secret') {
      this.localSecretDive = { x: normX, y: normY };
      this.localTurnStep = 'striker_kick';
      this.role = 'attack';
      this.phase = 'idle';
      this.hoveredDiveZone = null;
      this.showBanner('QABUL QILINDI', `Endi ${this.activeStrikerProfile.name} zarba beradi!`, 'post');
      this.emitHud();
      return;
    }

    this.keeperTargetX = normX;
    this.keeperTargetY = normY;
    this.hoveredDiveZone = null;
    this.phase = 'defend_runup';
    this.phaseTimer = 0;
    soundEngine.setCrowdMood('tense');

    const botShot = this.pendingBotShot ?? this.createBotShot();
    this.currentShot = botShot;
    this.lastSpeedKmh = botShot.speedKmh;
    this.emitHud();
  }

  // -------------------- 3D PARTICLES --------------------

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    kind: 'grass' | 'spark'
  ): void {
    const turfColors = [0x2a3320, 0x3b3424, 0x1e381f, 0x4b4230];
    for (let i = 0; i < count; i++) {
      const geo = kind === 'grass' ? this.grassBladeGeo : this.sphereParticleGeo;
      const color =
        kind === 'grass' ? turfColors[i % turfColors.length] : 0xe2e8f0;
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: kind === 'grass' ? 0.58 : 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      const speed = kind === 'grass' ? 1.1 + Math.random() * 1.4 : 1.4 + Math.random() * 1.6;
      const a = Math.random() * Math.PI * 2;
      this.particles.push({
        mesh,
        vx: Math.cos(a) * speed * 0.65,
        vy: (kind === 'grass' ? 0.85 : 1.1) + Math.random() * 1.1,
        vz: Math.sin(a) * speed * 0.65,
        life: 0,
        maxLife: kind === 'grass' ? 0.36 + Math.random() * 0.2 : 0.28 + Math.random() * 0.16,
        gravity: 9.8,
        rotSpeed: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
      });
      this.particleGroup.add(mesh);
    }
  }

  private clearParticles(): void {
    for (const p of this.particles) {
      this.particleGroup.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.particles = [];
  }

  private hideAimVisuals(): void {
    this.aimLine.visible = false;
    for (const d of this.aimDots) d.visible = false;
    this.reticleMesh.visible = false;
    this.reticleInnerMesh.visible = false;
  }

  // -------------------- OUTCOME RESOLUTION --------------------

  private resolveGoalLineImpact(): void {
    const shot = this.currentShot;
    if (!shot || this.flightOutcomeResolved) return;
    this.flightOutcomeResolved = true;

    const tx = shot.targetX;
    const ty = shot.targetY;
    const hitWorldX = tx * GOAL_HALF_W;
    const hitWorldY = ty * GOAL_HEIGHT;

    if (this.mode === 'online' && this.pendingOnlineResolution) {
      const res = this.pendingOnlineResolution;
      const out = res.outcome;
      const pHit = res.postHit ?? null;
      this.lastPostHitType = pHit;

      if (out === 'post') {
        this.lastOutcomeType = 'post';
        soundEngine.playPostClang();
        triggerHaptic('post');
        this.hitStopTimer = 0.055;
        this.triggerShake(0.3, 0.3);
        this.spawnBurst(hitWorldX, hitWorldY, 0, 12, 'spark');
        this.ballFreePhysics = true;
        if (pHit === 'out_bar') {
          this.ballVel.set((tx >= 0 ? 1 : -1) * 1.8, 3.2, 4.6);
        } else {
          this.ballVel.set(pHit === 'out_left' ? -3.4 : 3.4, ty > 0.85 ? 2.4 : 1.5, 4.8);
        }
        this.showBanner(pHit === 'out_bar' ? 'TO‘SIN!' : 'USTUN!', res.commentary, 'post');
      } else if (out === 'miss') {
        this.lastOutcomeType = 'miss';
        soundEngine.playCrowdMiss();
        this.ballFreePhysics = true;
        this.ballVel.set(tx * 3, 2, -6);
        this.showBanner('NOANIQ!', res.commentary, 'miss');
      } else if (out === 'saved') {
        this.lastOutcomeType = this.onlineIsLocalPlayerStriker ? 'saved' : 'keeper_save';
        soundEngine.playGloveSave();
        triggerHaptic('save');
        this.hitStopTimer = 0.045;
        this.triggerShake(0.18, 0.2);
        this.spawnBurst(hitWorldX, hitWorldY, 0.15, 8, 'spark');
        this.ballFreePhysics = true;
        this.ballVel.set((tx >= this.keeperTargetX ? 1 : -1) * 5.8, 3.2, 4.6);
        this.showBanner(
          this.onlineIsLocalPlayerStriker ? 'QAYTARILDI!' : 'SEYV!',
          `${this.activeKeeperProfile.name} · ${res.commentary}`,
          this.onlineIsLocalPlayerStriker ? 'save' : 'bonus'
        );
      } else {
        const isPostGoal = Boolean(pHit && pHit.startsWith('in_'));
        this.celebrationVariant = Math.random() < 0.55 ? 'slide' : 'jump';
        this.lastGoalImpactX = hitWorldX;
        this.lastOutcomeType = this.onlineIsLocalPlayerStriker
          ? out === 'corner_goal'
            ? 'corner_goal'
            : 'goal'
          : 'opponent_goal';
        this.pendingNetImpact = { strength: 0.65 + shot.power * 0.35, triggered: false };
        this.ballFreePhysics = true;

        if (isPostGoal) {
          soundEngine.playPostClang(true);
          triggerHaptic('post');
          this.hitStopTimer = 0.05;
          this.triggerShake(0.28, 0.28);
          this.spawnBurst(hitWorldX, hitWorldY, 0, 12, 'spark');
          if (pHit === 'in_bar') {
            this.ballVel.set(tx * 1.2, -5.8, -Math.max(8.5, shot.power * 11.5));
          } else {
            this.ballVel.set(pHit === 'in_left' ? 4.8 : -4.8, -0.6, -Math.max(9.2, shot.power * 12.2));
          }
          this.schedule(() => {
            this.stadium.triggerGoalFlash();
            soundEngine.playGoal(out === 'corner_goal');
            triggerHaptic(this.onlineIsLocalPlayerStriker ? 'goal' : 'save');
          }, 135);
        } else {
          this.stadium.triggerGoalFlash();
          soundEngine.playGoal(out === 'corner_goal');
          triggerHaptic(this.onlineIsLocalPlayerStriker ? 'goal' : 'save');
          this.triggerShake(out === 'corner_goal' ? 0.22 : 0.16, 0.24);
          this.ballVel.set(tx * 1.1, -0.32, -Math.max(11.0, shot.power * 16.5));
        }
        this.showBanner(
          pHit === 'in_bar'
            ? 'TO‘SINDAN GOL!'
            : isPostGoal
              ? 'USTUNDAN GOL!'
              : out === 'corner_goal'
                ? 'O‘RGIMCHAK UYI!'
                : 'GOL!',
          `${this.activeStrikerProfile.name} · ${res.shot.speedKmh} km/soat`,
          out === 'corner_goal' || isPostGoal ? 'bonus' : this.onlineIsLocalPlayerStriker ? 'goal' : 'miss',
          res.commentary
        );
      }
      this.phase = 'resolved';
      this.phaseTimer = 0;
      this.emitHud();
      return;
    }

    // Local / Bot outcome physics — shared deterministic post-in vs post-out geometry!
    const postHit = classifyGoalPostHit(tx, ty, shot.curve);
    this.lastPostHitType = postHit;
    const outWide = !postHit && (Math.abs(tx) > 1.045 || ty > 1.055);

    if (postHit && postHit.startsWith('out_')) {
      this.lastOutcomeType = 'post';
      soundEngine.playPostClang();
      triggerHaptic('post');
      this.hitStopTimer = 0.055;
      this.triggerShake(0.3, 0.3);
      this.spawnBurst(hitWorldX, hitWorldY, 0, 12, 'spark');
      this.ballFreePhysics = true;
      if (postHit === 'out_bar') {
        this.ballVel.set((tx >= 0 ? 1 : -1) * 1.8, 3.2, 4.6);
      } else {
        this.ballVel.set(postHit === 'out_left' ? -3.4 : 3.4, ty > 0.85 ? 2.4 : 1.5, 4.8);
      }
      this.completeKick('post', 0, shot);
      return;
    }

    if (outWide) {
      this.lastOutcomeType = 'miss';
      soundEngine.playCrowdMiss();
      this.ballFreePhysics = true;
      this.ballVel.set(tx * 3.5, 1.8, -6);
      this.completeKick('miss', 0, shot);
      return;
    }

    // Fair mind-game rules matching online multiplayer server!
    if (shot.style === 'panenka' && !postHit) {
      const caught = Math.abs(this.keeperTargetX) <= 0.34;
      if (caught) {
        this.keeperTargetY = ty;
        soundEngine.playGloveSave();
        triggerHaptic('save');
        this.hitStopTimer = 0.04;
        this.ballFreePhysics = true;
        this.ballVel.set(0, 1.4, 2.2);
        const isKeeperUser = this.mode === 'local2p' ? this.localStrikerSlot === 1 : shot.fromOpponent;
        this.lastOutcomeType = isKeeperUser ? 'keeper_save' : 'saved';
        this.completeKick(isKeeperUser ? 'keeper_save' : 'saved', isKeeperUser ? 200 : 0, shot);
        return;
      }
      this.lastGoalImpactX = hitWorldX;
      this.pendingNetImpact = { strength: 0.42, triggered: false };
      this.stadium.triggerGoalFlash();
      this.celebrationVariant = Math.random() < 0.5 ? 'slide' : 'jump';
      const isP1Scoring = this.mode === 'local2p' ? this.localStrikerSlot === 0 : !shot.fromOpponent;
      soundEngine.playGoal(true);
      triggerHaptic(isP1Scoring ? 'goal' : 'save');
      this.triggerShake(0.14, 0.2);
      this.ballFreePhysics = true;
      this.ballVel.set(tx * 0.4, -0.4, -6.5);
      this.lastOutcomeType = isP1Scoring ? 'corner_goal' : 'opponent_goal';
      this.completeKick(isP1Scoring ? 'goal' : 'opponent_goal', isP1Scoring ? 150 : 0, shot);
      return;
    }

    const isSideDive = Math.abs(this.keeperTargetX) > 0.25;
    const diveIsLow = isSideDive && this.keeperTargetY < 0.5;
    const diveIsHigh = isSideDive && this.keeperTargetY >= 0.5;

    // Strict realistic vertical separation: zero dead zone — low dives NEVER save high shots and vice versa!
    const beatsLowDive = diveIsLow && ty > 0.46;
    const beatsHighDive = diveIsHigh && ty < 0.48;

    const baseReachX =
      this.mode === 'local2p' ? 0.26 : this.difficulty === 'easy' ? 0.22 : this.difficulty === 'medium' ? 0.25 : 0.27;
    const stutterBonus = shot.style === 'stutter' ? 0.045 : 0;
    const cornerPenalty = isTopCorner(tx, ty) && shot.power > 0.85 ? 0.05 : 0;
    const playerBonus = shot.fromOpponent ? 0.03 : 0;

    const reachX = baseReachX + stutterBonus + playerBonus - cornerPenalty;
    const reachY = (isSideDive ? 0.2 : 0.28) + stutterBonus * 0.6 - cornerPenalty;

    const dx = Math.abs(this.keeperTargetX - tx);
    const dy = Math.abs(this.keeperTargetY - ty);
    const saved = !postHit && !beatsLowDive && !beatsHighDive && dx <= reachX && dy <= reachY;

    if (saved) {
      // Visually lock glove-contact height to the actual shot height on real saves
      this.keeperTargetY = ty;
      soundEngine.playGloveSave();
      triggerHaptic('save');
      this.hitStopTimer = 0.045;
      this.triggerShake(0.18, 0.2);
      this.spawnBurst(hitWorldX, hitWorldY, 0.15, 10, 'spark');
      this.ballFreePhysics = true;
      this.ballVel.set((tx >= this.keeperTargetX ? 1 : -1) * 5.8, 3.0, 4.4);
      const isKeeperUser = this.mode === 'local2p' ? this.localStrikerSlot === 1 : shot.fromOpponent;
      this.lastOutcomeType = isKeeperUser ? 'keeper_save' : 'saved';
      this.completeKick(
        isKeeperUser ? 'keeper_save' : 'saved',
        isKeeperUser ? (shot.style === 'stutter' ? 180 : 150) : 0,
        shot
      );
      return;
    }

    const isPostGoal = Boolean(postHit && postHit.startsWith('in_'));
    this.lastGoalImpactX = hitWorldX;
    this.pendingNetImpact = { strength: 0.65 + shot.power * 0.35, triggered: false };
    this.celebrationVariant = Math.random() < 0.55 ? 'slide' : 'jump';
    const corner = isTopCorner(tx, ty);
    const isP1Scoring = this.mode === 'local2p' ? this.localStrikerSlot === 0 : !shot.fromOpponent;

    this.ballFreePhysics = true;
    if (isPostGoal) {
      soundEngine.playPostClang(true);
      triggerHaptic('post');
      this.hitStopTimer = 0.05;
      this.triggerShake(0.28, 0.28);
      this.spawnBurst(hitWorldX, hitWorldY, 0, 12, 'spark');
      if (postHit === 'in_bar') {
        this.ballVel.set(tx * 1.2, -5.8, -Math.max(8.5, shot.power * 11.5));
      } else {
        this.ballVel.set(postHit === 'in_left' ? 4.8 : -4.8, -0.6, -Math.max(9.2, shot.power * 12.2));
      }
      this.schedule(() => {
        this.stadium.triggerGoalFlash();
        soundEngine.playGoal(Boolean(corner));
        triggerHaptic(isP1Scoring ? 'goal' : 'save');
      }, 135);
    } else {
      this.stadium.triggerGoalFlash();
      soundEngine.playGoal(Boolean(corner));
      triggerHaptic(isP1Scoring ? 'goal' : 'save');
      this.triggerShake(corner ? 0.24 : 0.16, 0.24);
      this.ballVel.set(tx * 1.1, -0.32, -Math.max(11.0, shot.power * 16.5));
    }
    this.lastOutcomeType = isP1Scoring ? (corner ? 'corner_goal' : 'goal') : 'opponent_goal';
    const goalPts =
      postHit === 'in_bar' ? 220 : isPostGoal ? (corner ? 260 : 180) : corner ? 250 : shot.style === 'stutter' ? 120 : 100;
    this.completeKick(isP1Scoring ? (corner ? 'corner_goal' : 'goal') : 'opponent_goal', isP1Scoring ? goalPts : 0, shot);
  }

  private completeKick(
    outcome: KickOutcome,
    basePoints: number,
    shot: ShotPlan
  ): void {
    this.phase = 'resolved';
    this.phaseTimer = 0;

    let awarded = basePoints;
    this.kickCounter += 1;

    if (outcome === 'goal' || outcome === 'corner_goal') {
      this.playerGoals += 1;
      this.streak += 1;
      this.bestStreakInMatch = Math.max(this.bestStreakInMatch, this.streak);
      const streakBonus = this.streak >= 3 ? 50 : 0;
      awarded += streakBonus;
      this.score += awarded;
      this.playerKicks.push(outcome);
      this.showBanner(
        this.lastPostHitType === 'in_bar'
          ? 'TO‘SINDAN GOL!'
          : this.lastPostHitType?.startsWith('in_')
            ? 'USTUNDAN GOL!'
            : outcome === 'corner_goal'
              ? 'O‘RGIMCHAK UYI!'
              : shot.style === 'panenka'
                ? 'PANENKA!'
                : shot.style === 'stutter'
                  ? 'CHALG‘ITIB GOL!'
                  : 'GOL!',
        `${this.activeStrikerProfile.name} · +${awarded} ochko · ${shot.speedKmh} km/s`,
        outcome === 'corner_goal' || shot.style === 'panenka' || this.lastPostHitType?.startsWith('in_')
          ? 'bonus'
          : 'goal',
        this.lastPostHitType === 'in_bar'
          ? 'To‘sindan ichkariga! Haqiqiy FIFA gol!'
          : this.lastPostHitType?.startsWith('in_')
            ? 'Ustundan ichkariga kirib gol! Fantastik aniqlik!'
            : outcome === 'corner_goal'
              ? pick(CORNER_COMMENTS)
              : pick(GOAL_COMMENTS)
      );
    } else if (outcome === 'saved') {
      this.streak = 0;
      this.mode === 'local2p' && this.localStrikerSlot === 1
        ? this.botKicks.push(outcome)
        : this.playerKicks.push(outcome);
      if (this.mode === 'streak') this.lives -= 1;
      this.showBanner('QAYTARILDI!', `${this.activeKeeperProfile.name} qutqardi`, 'save', pick(SAVE_COMMENTS));
    } else if (outcome === 'post') {
      this.streak = 0;
      this.mode === 'local2p' && this.localStrikerSlot === 1
        ? this.botKicks.push(outcome)
        : this.playerKicks.push(outcome);
      if (this.mode === 'streak') this.lives -= 1;
      this.showBanner(
        this.lastPostHitType === 'out_bar' ? 'TO‘SIN!' : 'USTUN!',
        pick(POST_COMMENTS),
        'post'
      );
    } else if (outcome === 'miss') {
      this.streak = 0;
      this.mode === 'local2p' && this.localStrikerSlot === 1
        ? this.botKicks.push(outcome)
        : this.playerKicks.push(outcome);
      if (this.mode === 'streak') this.lives -= 1;
      this.showBanner('NOANIQ!', 'To‘p darvozadan chetlab ketdi', 'miss');
    } else if (outcome === 'keeper_save') {
      this.score += awarded;
      this.botKicks.push(outcome);
      this.showBanner('SEYV!', `${this.activeKeeperProfile.name} · +${awarded} ochko`, 'bonus', pick(SAVE_COMMENTS));
    } else if (outcome === 'opponent_goal') {
      this.botGoals += 1;
      this.botKicks.push(outcome);
      this.showBanner('GOL!', `${this.activeStrikerProfile.name} gol urdi`, 'miss', pick(GOAL_COMMENTS));
    }

    this.kickHistory.push({
      id: this.kickCounter,
      role: shot.fromOpponent ? 'defend' : 'attack',
      actorName: this.activeStrikerProfile.name,
      outcome,
      points: awarded,
      speedKmh: shot.speedKmh,
      curve: shot.curve,
      targetX: shot.targetX,
      targetY: shot.targetY,
    });
    this.emitHud();

    // Generous 2.85s so players watch the white nylon net ripple THEN enjoy the celebration!
    this.schedule(() => {
      if (this.state !== 'PLAYING') return;
      this.advanceTurnOrFinish();
    }, 2850);
  }

  private checkEarlyDecision(): boolean {
    const pLeft = DUEL_ROUNDS - this.playerKicks.length;
    const bLeft = DUEL_ROUNDS - this.botKicks.length;
    return this.playerGoals > this.botGoals + bLeft || this.botGoals > this.playerGoals + pLeft;
  }

  private advanceTurnOrFinish(): void {
    if (this.mode === 'streak') {
      if (this.lives <= 0) {
        this.finishMatch();
        return;
      }
      this.round += 1;
      this.prepareTurn('attack');
      return;
    }

    if (this.mode === 'local2p') {
      if (this.localStrikerSlot === 0) {
        if (!this.isSuddenDeath && this.checkEarlyDecision()) {
          this.finishMatch();
          return;
        }
        this.prepareLocal2PTurn(1, 'keeper_secret');
        return;
      }
      if (!this.isSuddenDeath) {
        if (this.round >= DUEL_ROUNDS) {
          if (this.playerGoals !== this.botGoals) {
            this.finishMatch();
            return;
          }
          this.isSuddenDeath = true;
          this.round += 1;
          this.prepareLocal2PTurn(0, 'keeper_secret');
          return;
        }
        if (this.checkEarlyDecision()) {
          this.finishMatch();
          return;
        }
        this.round += 1;
        this.prepareLocal2PTurn(0, 'keeper_secret');
        return;
      }
      if (this.playerGoals !== this.botGoals) {
        this.finishMatch();
        return;
      }
      this.round += 1;
      this.prepareLocal2PTurn(0, 'keeper_secret');
      return;
    }

    if (this.role === 'attack') {
      if (!this.isSuddenDeath && this.checkEarlyDecision()) {
        this.finishMatch();
        return;
      }
      this.prepareTurn('defend');
      return;
    }
    if (!this.isSuddenDeath) {
      if (this.round >= DUEL_ROUNDS) {
        if (this.playerGoals !== this.botGoals) {
          this.finishMatch();
          return;
        }
        this.isSuddenDeath = true;
        this.round += 1;
        this.prepareTurn('attack');
        return;
      }
      if (this.checkEarlyDecision()) {
        this.finishMatch();
        return;
      }
      this.round += 1;
      this.prepareTurn('attack');
      return;
    }
    if (this.playerGoals !== this.botGoals) {
      this.finishMatch();
      return;
    }
    this.round += 1;
    this.prepareTurn('attack');
  }

  private finishMatch(): void {
    this.state = 'GAME_OVER';
    this.phase = 'idle';
    const won = this.mode === 'streak' ? null : this.playerGoals > this.botGoals;
    if (won === true) {
      soundEngine.playVictory();
    } else {
      soundEngine.playWhistle(true);
    }

    const attackKicks = this.kickHistory.filter((k) => k.role === 'attack');
    const avgSpeedKmh =
      attackKicks.length > 0
        ? Math.round(attackKicks.reduce((s, k) => s + k.speedKmh, 0) / attackKicks.length)
        : 0;

    this.emitHud();
    this.callbacks.onMatchEnd({
      mode: this.mode,
      difficulty: this.difficulty,
      leftName: this.playerProfile.name,
      rightName: this.guestProfile.name,
      playerGoals: this.playerGoals,
      botGoals: this.botGoals,
      score: this.score,
      bestStreakInMatch: this.bestStreakInMatch,
      won,
      isNewRecord:
        (this.mode === 'streak' && this.bestStreakInMatch > this.prevBestStreak) ||
        (this.mode === 'duel' && this.score > this.prevBestDuel),
      kicks: [...this.kickHistory],
      cornerGoals: this.kickHistory.filter((k) => k.outcome === 'corner_goal').length,
      savesMade: this.kickHistory.filter((k) => k.outcome === 'keeper_save').length,
      avgSpeedKmh,
    });
  }

  private triggerShake(intensity: number, duration: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  // -------------------- RENDER LOOP (WITH SOFTWARE-GL PACING) --------------------

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl.fenceSync) {
      this.timeoutId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.destroyed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.timeoutId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.timeoutId = window.setTimeout(cb, 80);
      }
    };
    this.timeoutId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame(): void {
    if (this.destroyed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.rafId = window.requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.destroyed) return;
    const now = performance.now();
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
    this.lastTs = now;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
    } else {
      this.update(rawDt);
    }

    this.renderer.render(this.scene, this.camera);
    this.scheduleNextFrame();
  }

  private update(dt: number): void {
    this.ambientTime += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.ambientTime * 3.5);

    this.stadium.update(dt);
    // Advance subtle drifting night-mist / floodlight drizzle droplets
    const mAttr = this.mistPoints.geometry.attributes.position as THREE.BufferAttribute;
    const mArr = this.mistPositions;
    for (let i = 0; i < mAttr.count; i++) {
      const ix = i * 3;
      mArr[ix] += dt * 0.22;
      mArr[ix + 1] -= dt * (1.25 + (i % 5) * 0.14);
      if (mArr[ix + 1] < 0) {
        mArr[ix + 1] = 10.5;
        mArr[ix] = (Math.random() - 0.5) * 30;
      }
      if (mArr[ix] > 15) mArr[ix] = -15;
    }
    mAttr.needsUpdate = true;
    this.stadium.setBonusVisible(this.state === 'PLAYING' && this.role === 'attack' && this.phase === 'idle', pulse);
    this.stadium.setDefendZonesVisible(
      this.state === 'PLAYING' && this.role === 'defend' && this.phase === 'defend_wait',
      this.hoveredDiveZone
    );

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      if (this.shakeTime === 0) this.shakeIntensity = 0;
    }

    // Update 3D particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particleGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      if (p.mesh.position.y < 0.03) {
        p.mesh.position.y = 0.03;
        p.vy *= -0.35;
        p.vx *= 0.72;
        p.vz *= 0.72;
      }
      p.mesh.rotation.x += p.rotSpeed.x * dt;
      p.mesh.rotation.y += p.rotSpeed.y * dt;
      p.mesh.rotation.z += p.rotSpeed.z * dt;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - p.life / p.maxLife);
    }

    // Auto-timeout in bot defend mode
    if (this.state === 'PLAYING' && this.mode === 'duel' && this.phase === 'defend_wait') {
      this.phaseTimer += dt;
      if (this.phaseTimer >= this.defendTimerMax) {
        this.triggerPlayerDive(0, 0.45);
      }
    }

    // Update live 3D gesture feint charging + EA FC 26 composure ring + curved trajectory ribbon
    if (this.state === 'PLAYING' && this.role === 'attack' && this.phase === 'idle') {
      // Detect natural hold-still pause while aiming to charge a Stutter-step fake!
      if (this.isDragging && this.dragPoints.length >= 2) {
        const holdSec = (performance.now() - this.lastMoveTs) / 1000;
        if (!this.stutterCharged && holdSec >= 0.24) {
          this.stutterCharged = true;
          soundEngine.playFeintTick();
          triggerHaptic('tap');
          this.emitHud();
        }
        // Refresh live preview every frame so slowing down / holding immediately flips ring & arc color
        this.aimPreview = this.computeShotFromDrag();
      }

      const plan =
        this.aimPreview ??
        (this.showKeyboardAim
          ? this.buildShotPlan(this.keyboardAim.x, this.keyboardAim.y, -this.keyboardAim.x * 0.22, 0.85, false)
          : null);

      const inFrame = plan ? Math.abs(plan.targetX) <= 1.02 && plan.targetY <= 1.04 : true;
      const corner = plan ? isTopCorner(plan.targetX, plan.targetY) : null;
      const colorHex = !inFrame
        ? 0xf43f5e
        : plan?.style === 'panenka'
          ? 0x38bdf8
          : this.stutterCharged || plan?.style === 'stutter'
            ? 0xfbbf24
            : corner
              ? 0xfbbf24
              : 0x34d399;

      // Animate EA FC 26 diegetic composure ring flat under the football
      this.ballRingGroup.visible = true;
      const ringPulse = 0.5 + 0.5 * Math.sin(this.ambientTime * (this.stutterCharged ? 9.5 : 3.8));
      const holdProgress = this.isDragging
        ? Math.min(1, (performance.now() - this.lastMoveTs) / 240)
        : 0;
      const outerScale = this.stutterCharged
        ? 0.9 + ringPulse * 0.1
        : this.isDragging
          ? 1.06 - holdProgress * 0.16
          : 0.96 + ringPulse * 0.08;
      this.ballRingOuter.scale.setScalar(outerScale);
      this.ballRingInner.scale.setScalar(
        this.stutterCharged ? 0.86 + ringPulse * 0.08 : this.isDragging ? 0.92 : 0.9 + ringPulse * 0.06
      );
      this.ballRingGroup.rotation.z += dt * (this.stutterCharged ? 1.6 : 0.35);
      (this.ballRingOuter.material as THREE.MeshBasicMaterial).color.setHex(
        this.isDragging ? colorHex : 0xf8fafc
      );
      (this.ballRingOuter.material as THREE.MeshBasicMaterial).opacity = this.isDragging ? 0.86 : 0.44;
      (this.ballRingInner.material as THREE.MeshBasicMaterial).color.setHex(
        this.isDragging ? colorHex : 0x34d399
      );
      (this.ballRingInner.material as THREE.MeshBasicMaterial).opacity = this.isDragging ? 0.95 : 0.68;
      for (const tick of this.ballRingTicks) {
        (tick.material as THREE.MeshBasicMaterial).color.setHex(this.isDragging ? colorHex : 0xf8fafc);
        (tick.material as THREE.MeshBasicMaterial).opacity = this.isDragging ? 0.9 : 0.55;
      }

      if (plan) {
        // Smooth 32-segment drawn trajectory line synced with exact Magnus physics
        const posAttr = this.aimLineGeo.attributes.position as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < 32; i++) {
          const p = this.sampleBallPosition(i / 31, plan);
          arr[i * 3] = p.x;
          arr[i * 3 + 1] = p.y;
          arr[i * 3 + 2] = p.z;
        }
        posAttr.needsUpdate = true;
        this.aimLineMat.color.setHex(colorHex);
        this.aimLine.visible = true;

        for (let i = 0; i < this.aimDots.length; i++) {
          const p = this.sampleBallPosition((i + 1) / this.aimDots.length, plan);
          this.aimDots[i].position.set(p.x, p.y, p.z);
          this.aimDots[i].scale.setScalar(0.75 + (i / this.aimDots.length) * 0.45);
          this.aimDots[i].visible = true;
          const dm = this.aimDots[i].material as THREE.MeshBasicMaterial;
          dm.color.setHex(colorHex);
          dm.opacity = 0.25 + (i / this.aimDots.length) * 0.55;
        }
        const rx = plan.targetX * GOAL_HALF_W;
        const ry = plan.targetY * GOAL_HEIGHT;
        this.reticleMesh.position.set(rx, ry, 0.08);
        this.reticleMesh.scale.setScalar(this.stutterCharged ? 0.9 + ringPulse * 0.14 : 1);
        (this.reticleMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
        this.reticleMesh.visible = true;
        this.reticleInnerMesh.position.set(rx, ry, 0.085);
        (this.reticleInnerMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
        this.reticleInnerMesh.visible = true;
      } else if (this.hoveredGoalPoint && !this.isDragging) {
        this.aimLine.visible = false;
        for (const d of this.aimDots) d.visible = false;
        const rx = this.hoveredGoalPoint.x * GOAL_HALF_W;
        const ry = this.hoveredGoalPoint.y * GOAL_HEIGHT;
        this.reticleMesh.position.set(rx, ry, 0.08);
        this.reticleMesh.scale.setScalar(1);
        (this.reticleMesh.material as THREE.MeshBasicMaterial).color.setHex(0xf8fafc);
        this.reticleMesh.visible = true;
        this.reticleInnerMesh.position.set(rx, ry, 0.085);
        (this.reticleInnerMesh.material as THREE.MeshBasicMaterial).color.setHex(0x34d399);
        this.reticleInnerMesh.visible = true;
      } else {
        this.hideAimVisuals();
      }
    } else {
      this.ballRingGroup.visible = false;
      this.hideAimVisuals();
    }

    // ---------- ACTOR ANIMATIONS ----------
    let strikerAnim: PlayerAnimState = 'idle';
    let keeperAnim: PlayerAnimState = 'keeper_idle';
    let strikerProg = 0;
    let keeperProg = 0;

    if (this.phase === 'runup' || this.phase === 'defend_runup') {
      this.phaseTimer += dt;
      const style: KickStyle = this.currentShot?.style ?? 'normal';
      const runDur = style === 'stutter' ? 0.96 : style === 'panenka' ? 0.72 : 0.56;
      const p = Math.min(1, this.phaseTimer / runDur);

      let travelT = p;
      if (style === 'stutter') {
        // Realistic pause-and-go check-step mid-stride (Neymar / Jorginho style)
        if (p < 0.36) {
          travelT = (p / 0.36) * 0.48;
          strikerAnim = 'runup';
          strikerProg = p / 0.36;
        } else if (p < 0.64) {
          travelT = 0.48 + ((p - 0.36) / 0.28) * 0.1;
          strikerAnim = 'runup_stutter';
          strikerProg = (p - 0.36) / 0.28;
        } else if (p < 0.8) {
          travelT = 0.58 + ((p - 0.64) / 0.16) * 0.28;
          strikerAnim = 'runup';
          strikerProg = (p - 0.64) / 0.16;
        } else {
          travelT = 0.86 + ((p - 0.8) / 0.2) * 0.14;
          strikerAnim = 'kick';
          strikerProg = (p - 0.8) / 0.2;
        }
      } else if (style === 'panenka') {
        strikerAnim = p < 0.68 ? 'runup' : 'kick_panenka';
        strikerProg = p < 0.68 ? p / 0.68 : (p - 0.68) / 0.32;
      } else {
        strikerAnim = p < 0.72 ? 'runup' : 'kick';
        strikerProg = p < 0.72 ? p / 0.72 : (p - 0.72) / 0.28;
      }

      const sx = THREE.MathUtils.lerp(-1.02, -0.34, travelT);
      const sz = THREE.MathUtils.lerp(PENALTY_SPOT_Z + 1.85, PENALTY_SPOT_Z + 0.35, travelT);
      this.strikerRig.root.position.set(sx, 0, sz);
      this.strikerRig.root.rotation.y = THREE.MathUtils.lerp(-0.28, -0.06, travelT);

      if (this.phaseTimer >= runDur) {
        const shot = this.currentShot;
        if (shot) {
          this.phase = 'flight';
          this.phaseTimer = 0;
          this.keeperDiving = true;
          this.keeperStartX = this.keeperRig.root.position.x;
          this.keeperDiveProgress = 0;
          this.keeperLandedDustSpawned = false;
          soundEngine.playKick(shot.style === 'panenka' ? 0.35 : shot.power);
          triggerHaptic('kick');
          this.spawnBurst(0, 0.04, PENALTY_SPOT_Z, shot.style === 'panenka' ? 3 : 6, 'grass');
        }
      }
    } else if (this.phase === 'flight' && this.currentShot) {
      const shot = this.currentShot;
      this.phaseTimer += dt;
      const t = Math.min(1, this.phaseTimer / shot.duration);
      strikerAnim = shot.style === 'panenka' ? 'kick_panenka' : 'kick';
      strikerProg = 1;

      const pos = this.sampleBallPosition(t, shot);
      this.ballPos.set(pos.x, pos.y, pos.z);
      this.ballMesh.position.copy(this.ballPos);
      this.ballMesh.rotation.x -= shot.power * 24 * dt;
      this.ballMesh.rotation.y += shot.curve * 18 * dt;
      this.ballShadow.position.set(pos.x, 0.025, pos.z);

      this.trailHistory.unshift(this.ballPos.clone());
      if (this.trailHistory.length > this.trailMeshes.length) this.trailHistory.pop();

      if (t >= 1 && !this.flightOutcomeResolved) this.resolveGoalLineImpact();
    } else if (this.phase === 'resolved') {
      this.phaseTimer += dt;
      const isGoalOutcome =
        this.lastOutcomeType === 'goal' ||
        this.lastOutcomeType === 'corner_goal' ||
        this.lastOutcomeType === 'opponent_goal';
      const isSaveOutcome =
        this.lastOutcomeType === 'saved' || this.lastOutcomeType === 'keeper_save';

      if (isGoalOutcome) {
        // Striker CELEBRATES (knee slide OR joyful jump!) — Keeper drops sadly on knees above grass!
        strikerAnim = this.celebrationVariant === 'slide' ? 'celebrate_slide' : 'celebrate_jump';
        strikerProg = Math.min(1, this.phaseTimer / 0.85);
        this.strikerRig.setNameTagVisible(true);
        if (this.celebrationVariant === 'slide' && this.phaseTimer < 1.55) {
          if (!this.slideSfxPlayed && this.phaseTimer > 0.14) {
            this.slideSfxPlayed = true;
            soundEngine.playSlide();
          }
          this.strikerRig.root.position.z = Math.max(5.8, this.strikerRig.root.position.z - dt * 2.2);
          this.strikerRig.root.position.x += dt * 0.3;
          if (Math.random() < 0.2) {
            this.spawnBurst(this.strikerRig.root.position.x, 0.04, this.strikerRig.root.position.z, 1, 'grass');
          }
        }
        this.strikerRig.root.rotation.y = THREE.MathUtils.damp(this.strikerRig.root.rotation.y, Math.PI * 0.15, 4, dt);

        if (this.phaseTimer > 0.48) {
          keeperAnim = 'keeper_sad';
          keeperProg = Math.min(1, (this.phaseTimer - 0.48) / 0.72);
        }
      } else if (isSaveOutcome) {
        strikerAnim = 'disappointed';
        if (this.phaseTimer > 0.42) {
          keeperAnim = 'keeper_celebrate';
          this.keeperRig.root.position.y = 0;
          keeperProg = Math.min(1, (this.phaseTimer - 0.42) / 0.72);
        }
      } else {
        strikerAnim = 'disappointed';
        if (this.phaseTimer > 0.5) {
          keeperAnim = 'keeper_celebrate';
          keeperProg = Math.min(1, (this.phaseTimer - 0.5) / 0.72);
        }
      }
    }

    // Grounded goalkeeper push-off dive physics synced directly to shot duration
    if (this.keeperDiving && keeperAnim !== 'keeper_celebrate' && keeperAnim !== 'keeper_sad') {
      keeperAnim = 'keeper_dive';
      const diveSpeed = this.currentShot ? 0.86 / Math.max(0.38, this.currentShot.duration) : 1.75;
      this.keeperDiveProgress = Math.min(1, this.keeperDiveProgress + dt * diveSpeed);
      const t = 1 - Math.pow(1 - this.keeperDiveProgress, 2.5);
      const targetWorldX = this.keeperTargetX * (GOAL_HALF_W - 0.55);
      this.keeperRig.root.position.x = THREE.MathUtils.lerp(this.keeperStartX, targetWorldX, t);

      if (this.keeperDiveProgress > 0.8 && !this.keeperLandedDustSpawned && Math.abs(this.keeperTargetX) > 0.18 && this.keeperTargetY < 0.5) {
        this.keeperLandedDustSpawned = true;
        this.spawnBurst(this.keeperRig.root.position.x, 0.04, 0.25, 6, 'grass');
      }
    } else if (keeperAnim === 'keeper_idle' && !this.keeperDiving) {
      this.keeperRig.root.position.x = Math.sin(this.ambientTime * 2.2) * 0.18;
    }

    this.strikerRig.updatePose(strikerAnim, this.ambientTime, strikerProg);
    this.keeperRig.updatePose(
      keeperAnim,
      this.ambientTime,
      this.keeperDiving && keeperAnim === 'keeper_dive' ? this.keeperDiveProgress : keeperProg,
      this.keeperTargetX,
      this.keeperTargetY
    );

    // Ball free physics after goal/save/post impact
    if (this.ballFreePhysics) {
      this.ballVel.y -= 9.8 * dt;
      this.ballPos.addScaledVector(this.ballVel, dt);
      if (this.ballPos.y < BALL_RADIUS) {
        this.ballPos.y = BALL_RADIUS;
        this.ballVel.y = Math.abs(this.ballVel.y) * 0.48;
        this.ballVel.x *= 0.8;
        this.ballVel.z *= 0.8;
      }
      // Physical ball collision against white nylon back net -> triggers synchronized dramatic surge & ripple!
      if (
        this.pendingNetImpact &&
        !this.pendingNetImpact.triggered &&
        this.ballPos.z <= -GOAL_DEPTH * 0.56 &&
        Math.abs(this.ballPos.x) < GOAL_HALF_W + 0.15
      ) {
        this.pendingNetImpact.triggered = true;
        this.stadium.triggerNetImpact(
          this.ballPos.x,
          Math.max(0.24, Math.min(GOAL_HEIGHT - 0.1, this.ballPos.y)),
          this.pendingNetImpact.strength
        );
        this.ballVel.z = Math.abs(this.ballVel.z) * 0.14;
        this.ballVel.x *= 0.25;
        this.ballVel.y = Math.min(this.ballVel.y * 0.2, 0.3);
      }
      if (this.ballPos.z < -GOAL_DEPTH * 0.78 && Math.abs(this.ballPos.x) < GOAL_HALF_W) {
        this.ballPos.z = -GOAL_DEPTH * 0.78;
        this.ballVel.z = Math.abs(this.ballVel.z) * 0.22;
        this.ballVel.x *= 0.55;
      }
      // Keep ball softly caught inside side & roof net boundaries
      if (this.pendingNetImpact) {
        if (Math.abs(this.ballPos.x) > GOAL_HALF_W - BALL_RADIUS && this.ballPos.z < 0) {
          this.ballPos.x = Math.sign(this.ballPos.x) * (GOAL_HALF_W - BALL_RADIUS);
          this.ballVel.x *= -0.25;
        }
        if (this.ballPos.y > GOAL_HEIGHT - BALL_RADIUS && this.ballPos.z < 0) {
          this.ballPos.y = GOAL_HEIGHT - BALL_RADIUS;
          this.ballVel.y = -Math.abs(this.ballVel.y) * 0.3;
        }
      }
      this.ballMesh.position.copy(this.ballPos);
      this.ballMesh.rotation.x += this.ballVel.z * 2 * dt;
      this.ballShadow.position.set(this.ballPos.x, 0.025, this.ballPos.z);
    }

    // Ultra-subtle high-power aerodynamic blur streak only (no arcade bubbles)
    const showStreak =
      this.phase === 'flight' && Boolean(this.currentShot && this.currentShot.power > 0.72);
    for (let i = 0; i < this.trailMeshes.length; i++) {
      const tm = this.trailMeshes[i];
      if (showStreak && i < this.trailHistory.length) {
        tm.position.copy(this.trailHistory[i]);
        const frac = 1 - i / this.trailMeshes.length;
        tm.scale.setScalar(0.55 + frac * 0.45);
        (tm.material as THREE.MeshBasicMaterial).opacity = frac * 0.11;
        tm.visible = true;
      } else {
        tm.visible = false;
      }
    }

    // ---------- CLASSIC PES 2013 BROADCAST CAMERA CHOREOGRAPHY ----------
    const isPortrait = this.height > this.width * 1.05;
    if (this.state === 'TITLE_MENU') {
      _camTargetPos.set(Math.sin(this.ambientTime * 0.2) * 2.2, 2.15, isPortrait ? 17.4 : 16.8);
      _camTargetLook.set(0, 1.08, 1.2);
    } else if (this.phase === 'runup' || this.phase === 'defend_runup') {
      // Stay cleanly behind the taker during run-up so the opponent's kick & direction are crystal clear!
      _camTargetPos.set(0, 2.38, isPortrait ? 18.2 : 17.4);
      _camTargetLook.set(0, 1.06, 0);
    } else if (this.phase === 'flight') {
      // Smooth forward glide behind the ball without jumping inside the kicker
      _camTargetPos.set(this.ballPos.x * 0.2, 1.94, isPortrait ? 15.8 : 14.8);
      _camTargetLook.set(this.ballPos.x * 0.38, 1.15, 0);
    } else if (this.phase === 'resolved') {
      const isGoal =
        this.lastOutcomeType === 'goal' ||
        this.lastOutcomeType === 'corner_goal' ||
        this.lastOutcomeType === 'opponent_goal';
      if (isGoal && this.phaseTimer < (this.lastPostHitType?.startsWith('in_') ? 0.96 : 0.78)) {
        // Hold briefly on the goal net pocket (longer after dramatic post-and-in bounce!)
        _camTargetPos.set(this.lastGoalImpactX * 0.28, 1.56, isPortrait ? 11.8 : 9.8);
        _camTargetLook.set(this.lastGoalImpactX * 0.45, 1.12, -0.8);
      } else if (isGoal) {
        const sp = this.strikerRig.root.position;
        _camTargetPos.set(sp.x + 2.0, 1.4, sp.z + 3.4);
        _camTargetLook.set(sp.x, 0.94, sp.z);
      } else {
        const kp = this.keeperRig.root.position;
        _camTargetPos.set(kp.x - 1.45, 1.38, 4.3);
        _camTargetLook.set(kp.x, 1.12, 0.2);
      }
    } else if (this.role === 'defend') {
      // Pulled back behind the opponent (not over the shoulder) so striker, ball & whole goal are visible!
      _camTargetPos.set(this.pointerParallax.x * 0.28, 2.48 - this.pointerParallax.y * 0.08, isPortrait ? 18.8 : 18.2);
      _camTargetLook.set(0, 1.04, 0);
    } else {
      // EA FC 26 behind-the-taker camera with subtle focus dolly-in when shaping/charging a shot
      const dollyZ = this.stutterCharged ? -0.95 : this.isDragging ? -0.45 : 0;
      _camTargetPos.set(
        0.18 + this.pointerParallax.x * 0.32,
        (this.stutterCharged ? 2.16 : 2.25) - this.pointerParallax.y * 0.08,
        (isPortrait ? 17.8 : 17.4) + dollyZ
      );
      _camTargetLook.set(0, 1.05, 0);
    }

    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _camTargetPos.x, 4.2, dt);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _camTargetPos.y, 4.2, dt);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _camTargetPos.z, 4.2, dt);

    if (this.shakeTime > 0) {
      const s = this.shakeIntensity * (this.shakeTime / 0.28);
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }

    _camCurrentLook.x = THREE.MathUtils.damp(_camCurrentLook.x, _camTargetLook.x, 5.0, dt);
    _camCurrentLook.y = THREE.MathUtils.damp(_camCurrentLook.y, _camTargetLook.y, 5.0, dt);
    _camCurrentLook.z = THREE.MathUtils.damp(_camCurrentLook.z, _camTargetLook.z, 5.0, dt);
    this.camera.lookAt(_camCurrentLook);
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearTimers();
    if (this.rafId) window.cancelAnimationFrame(this.rafId);
    if (this.timeoutId) window.clearTimeout(this.timeoutId);
    this.clearParticles();
    this.stadium.dispose();
    this.strikerRig.dispose();
    this.keeperRig.dispose();
    this.envTex.dispose();
    this.pmremGenerator.dispose();
    this.sphereParticleGeo.dispose();
    this.confettiGeo.dispose();
    this.grassBladeGeo.dispose();
    this.aimLineGeo.dispose();
    this.aimLineMat.dispose();
    this.reticleInnerMesh.geometry.dispose();
    (this.reticleInnerMesh.material as THREE.Material).dispose();
    this.ballRingOuter.geometry.dispose();
    (this.ballRingOuter.material as THREE.Material).dispose();
    this.ballRingInner.geometry.dispose();
    (this.ballRingInner.material as THREE.Material).dispose();
    if (this.ballRingTicks[0]) this.ballRingTicks[0].geometry.dispose();
    for (const tick of this.ballRingTicks) (tick.material as THREE.Material).dispose();
    this.mistPoints.geometry.dispose();
    (this.mistPoints.material as THREE.Material).dispose();
    this.mistTex.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
