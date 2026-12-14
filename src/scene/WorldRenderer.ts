import * as THREE from "three";
import {
  ELEMENT_COLORS,
  RECRUITMENT_BAIT_AMOUNT,
  WORLD_X_LIMIT,
  WORLD_Y_LIMIT,
  worldToFogIndex,
} from "../game/gameConfig";
import type { CommandMode, GameState, WorldPoint } from "../game/model";
import { SlimeActor } from "./actors/SlimeActor";
import { OpenWorld } from "./world/OpenWorld";

const DEFAULT_ZOOM = 32;
const MIN_ZOOM = 13;
const MAX_ZOOM = 68;
const CAMERA_OFFSET = new THREE.Vector3(32, 34, 32);

export class WorldRenderer {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-16, 16, 12, -12, 0.1, 200);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world: OpenWorld;
  private readonly slimes = new Map<string, SlimeActor>();
  private readonly droppedFoodMeshes = new Map<string, THREE.Mesh>();
  private readonly projectileMeshes = new Map<string, THREE.Group>();
  private readonly orderLines = new THREE.Group();
  private readonly lineMat = new THREE.LineBasicMaterial({ color: 0x7effb2, transparent: true, opacity: 0.72 });
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly selectionBox = document.createElement("div");

  private readonly camTarget = new THREE.Vector3(-1.5, 0, -0.5);
  private readonly desiredTarget = new THREE.Vector3(-1.5, 0, -0.5);
  private readonly keys = new Set<string>();
  private zoomHeight = DEFAULT_ZOOM;
  private isPanning = false;
  private panPointerId: number | null = null;
  private pendingRightClick: { pointerId: number; x: number; y: number } | null = null;
  private panX = 0;
  private panY = 0;
  private cursorScreenX = -1;
  private cursorScreenY = -1;
  private cursorInside = false;
  private elapsed = 0;
  private latestState: GameState | null = null;
  private activeMode: CommandMode = "command";
  private pendingSelection: {
    pointerId: number;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    additive: boolean;
    modeAtPress: CommandMode;
  } | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onSelectAt: (pt: WorldPoint, mode: "replace" | "toggle") => void,
    private readonly onSelectIds: (ids: string[], mode: "replace" | "add") => void,
    private readonly onLeftAction: (pt: WorldPoint) => void,
    private readonly onRightClick: (pt: WorldPoint) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene.background = new THREE.Color(0x162228);
    this.scene.fog = new THREE.Fog(0x162228, 110, 260);

    this.scene.add(new THREE.HemisphereLight(0xcbe8ff, 0x3b4d3e, 1.45));
    const sun = new THREE.DirectionalLight(0xffdfb0, 2.0);
    sun.position.set(-40, 56, 36);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -112;
    sun.shadow.camera.right = 112;
    sun.shadow.camera.top = 88;
    sun.shadow.camera.bottom = -88;
    sun.shadow.normalBias = 0.05;
    this.scene.add(sun);

    this.world = new OpenWorld(this.scene);
    this.scene.add(this.orderLines);
    this.selectionBox.className = "bv-selection-box";
    this.selectionBox.hidden = true;
    canvas.parentElement?.append(this.selectionBox);

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointerenter", this.handlePointerEnter);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
    canvas.addEventListener("contextmenu", this.handleContextMenu);
    canvas.addEventListener("wheel", this.handleWheel, { passive: false });
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  focusWorld(x: number, y: number): void {
    this.desiredTarget.x = THREE.MathUtils.clamp(x, -WORLD_X_LIMIT + 6, WORLD_X_LIMIT - 6);
    this.desiredTarget.z = THREE.MathUtils.clamp(y, -WORLD_Y_LIMIT + 5, WORLD_Y_LIMIT - 5);
  }

  setFogOfWarEnabled(enabled: boolean): void {
    this.world.setFogOfWarEnabled(enabled);
  }

  getCameraTarget(): WorldPoint {
    return { x: this.camTarget.x, y: this.camTarget.z };
  }

  setCommandMode(mode: CommandMode): void {
    this.activeMode = mode;
  }

  render(state: GameState, deltaSeconds: number): void {
    this.latestState = state;
    const dt = Math.max(0, Math.min(deltaSeconds, 0.1));
    this.elapsed += dt;
    this.updateCamera(dt);
    this.updateSlimes(state);
    this.updateCombatProjectiles(state);
    this.updateOrderLines(state);
    this.updateDroppedFood(state);
    this.world.update(state, this.elapsed);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointerenter", this.handlePointerEnter);
    this.canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    this.canvas.removeEventListener("contextmenu", this.handleContextMenu);
    this.canvas.removeEventListener("wheel", this.handleWheel);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    this.resizeObserver.disconnect();
    this.selectionBox.remove();
    this.renderer.dispose();
  }

  private updateCamera(dt: number): void {
    const panSpeed = 46 * (this.zoomHeight / DEFAULT_ZOOM);
    let fwd = 0;
    let right = 0;
    if (this.keys.has("w") || this.keys.has("arrowup")) fwd += 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) fwd -= 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) right += 1;
    if (this.keys.has("a") || this.keys.has("arrowleft")) right -= 1;

    // Age of Empires-style mouse edge scrolling when pointer is near viewport border
    if (!this.isPanning && this.cursorInside && this.cursorScreenX >= 0) {
      const b = this.canvas.getBoundingClientRect();
      const margin = THREE.MathUtils.clamp(Math.min(b.width, b.height) * 0.045, 24, 48);
      const edgeStrength = (distance: number): number => {
        const progress = THREE.MathUtils.clamp((margin - distance) / margin, 0, 1);
        return progress * progress * (3 - 2 * progress);
      };

      if (this.cursorScreenX < margin) right -= edgeStrength(this.cursorScreenX);
      else if (this.cursorScreenX > b.width - margin) right += edgeStrength(b.width - this.cursorScreenX);
      if (this.cursorScreenY < margin) fwd += edgeStrength(this.cursorScreenY);
      else if (this.cursorScreenY > b.height - margin) fwd -= edgeStrength(b.height - this.cursorScreenY);
    }

    if (fwd !== 0 || right !== 0) {
      const mag = Math.hypot(fwd, right) || 1;
      const nf = fwd / mag;
      const nr = right / mag;
      this.desiredTarget.x += (nr * 0.707 - nf * 0.707) * panSpeed * dt;
      this.desiredTarget.z += (-nr * 0.707 - nf * 0.707) * panSpeed * dt;
      this.desiredTarget.x = THREE.MathUtils.clamp(this.desiredTarget.x, -WORLD_X_LIMIT + 6, WORLD_X_LIMIT - 6);
      this.desiredTarget.z = THREE.MathUtils.clamp(this.desiredTarget.z, -WORLD_Y_LIMIT + 5, WORLD_Y_LIMIT - 5);
    }

    // Smooth RTS camera easing
    const ease = 1 - Math.exp(-12 * dt);
    this.camTarget.lerp(this.desiredTarget, ease);

    this.camera.position.copy(this.camTarget).add(CAMERA_OFFSET);
    this.camera.lookAt(this.camTarget);
  }

  private updateOrderLines(state: GameState): void {
    while (this.orderLines.children.length > 0) {
      const line = this.orderLines.children[0] as THREE.Line;
      line.geometry.dispose();
      this.orderLines.remove(line);
    }
    for (const s of state.slimes) {
      if (s.faction !== "colony" || !s.selected) continue;
      if (s.order === "idle" || s.order === "wander") continue;
      const dist = Math.hypot(s.targetX - s.x, s.targetY - s.y);
      if (dist < 0.8) continue;
      const pts = [
        new THREE.Vector3(s.x, 0.14, s.y),
        new THREE.Vector3(s.targetX, 0.14, s.targetY),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      this.orderLines.add(new THREE.Line(geo, this.lineMat));
    }
  }

  private updateSlimes(state: GameState): void {
    const activeIds = new Set(state.slimes.map((s) => s.id));
    for (const [id, actor] of this.slimes) {
      if (activeIds.has(id)) continue;
      this.scene.remove(actor.root);
      actor.dispose();
      this.slimes.delete(id);
    }
    for (const s of state.slimes) {
      let actor = this.slimes.get(s.id);
      if (!actor) {
        actor = new SlimeActor(s);
        this.slimes.set(s.id, actor);
        this.scene.add(actor.root);
      }
      const frozenUnderfoot = state.patches.some((patch) =>
        patch.type === "frost" && Math.hypot(patch.x - s.x, patch.y - s.y) < patch.radius,
      );
      actor.update(s, this.elapsed, frozenUnderfoot);
    }
  }

  private updateDroppedFood(state: GameState): void {
    const active = new Set(state.droppedFood.map((f) => f.id));
    for (const [id, mesh] of this.droppedFoodMeshes) {
      if (active.has(id)) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.droppedFoodMeshes.delete(id);
    }
    for (const f of state.droppedFood) {
      let m = this.droppedFoodMeshes.get(f.id);
      if (!m) {
        m = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 14, 10),
          new THREE.MeshPhysicalMaterial({ color: 0xffd055, emissive: 0xffb830, emissiveIntensity: 0.45, roughness: 0.15, clearcoat: 1 }),
        );
        this.scene.add(m);
        this.droppedFoodMeshes.set(f.id, m);
      }
      m.position.set(f.x, 0.25 + Math.sin(this.elapsed * 3.5 + f.x) * 0.05, f.y);
      const baitPulse = 0.94 + Math.sin(this.elapsed * 6 + f.x) * 0.06;
      m.scale.setScalar(Math.max(0.65, Math.sqrt(f.amount / RECRUITMENT_BAIT_AMOUNT)) * baitPulse);
      (m.material as THREE.MeshPhysicalMaterial).emissiveIntensity = 0.34 + baitPulse * 0.12;
    }
  }

  private updateCombatProjectiles(state: GameState): void {
    const active = new Set(state.projectiles.map((projectile) => projectile.id));
    for (const [id, group] of this.projectileMeshes) {
      if (active.has(id)) continue;
      this.scene.remove(group);
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.geometry) return;
        mesh.geometry.dispose();
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) material?.dispose();
      });
      this.projectileMeshes.delete(id);
    }

    for (const projectile of state.projectiles) {
      let group = this.projectileMeshes.get(projectile.id);
      if (!group) {
        const color = ELEMENT_COLORS[projectile.element];
        group = new THREE.Group();
        const coreGeometry = projectile.element === "ice"
          ? new THREE.OctahedronGeometry(projectile.radius * 1.25, 0)
          : new THREE.SphereGeometry(projectile.radius, 12, 10);
        const core = new THREE.Mesh(
          coreGeometry,
          new THREE.MeshBasicMaterial({ color, toneMapped: false }),
        );
        core.castShadow = true;
        group.add(core);
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(projectile.radius * 1.9, 10, 8),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false }),
        );
        group.add(halo);
        const trail = new THREE.Mesh(
          new THREE.SphereGeometry(projectile.radius * 0.8, 10, 8),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false }),
        );
        trail.position.z = -projectile.radius * 1.25;
        trail.scale.set(0.7, 0.7, 1.7);
        group.add(trail);
        this.scene.add(group);
        this.projectileMeshes.set(projectile.id, group);
      }

      const progress = THREE.MathUtils.clamp(1 - projectile.life / projectile.duration, 0, 1);
      group.position.set(projectile.x, 0.55 + Math.sin(progress * Math.PI) * 1.8, projectile.y);
      group.rotation.y = Math.atan2(projectile.velocityX, projectile.velocityY);
      group.scale.setScalar(0.9 + Math.sin(this.elapsed * 24 + projectile.x) * 0.12);
    }
  }

  private resize(): void {
    const b = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    if (b.width <= 0 || b.height <= 0) return;
    this.renderer.setSize(b.width, b.height, false);
    const aspect = b.width / b.height;
    const h = this.zoomHeight;
    const w = h * aspect;
    this.camera.left = -w / 2;
    this.camera.right = w / 2;
    this.camera.top = h / 2;
    this.camera.bottom = -h / 2;
    this.camera.updateProjectionMatrix();
  }

  private project(event: PointerEvent): WorldPoint | null {
    const b = this.canvas.getBoundingClientRect();
    if (b.width <= 0 || b.height <= 0) return null;
    this.pointer.set(((event.clientX - b.left) / b.width) * 2 - 1, -((event.clientY - b.top) / b.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? { x: hit.x, y: hit.z } : null;
  }

  private findSlimeAt(
    event: PointerEvent,
    faction: "colony" | "wild",
    maximumFallbackRadius = Number.POSITIVE_INFINITY,
  ): GameState["slimes"][number] | null {
    if (!this.latestState) return null;
    const bounds = this.canvas.getBoundingClientRect();
    const clickX = event.clientX - bounds.left;
    const clickY = event.clientY - bounds.top;
    let closest: GameState["slimes"][number] | null = null;
    const fallbackRadius = Math.min(maximumFallbackRadius, THREE.MathUtils.clamp(108 * DEFAULT_ZOOM / this.zoomHeight, 48, 132));
    let closestScreenDistance = fallbackRadius;
    const projected = new THREE.Vector3();

    for (const slime of this.latestState.slimes) {
      if (slime.faction !== faction) continue;
      projected.set(slime.x, 0.48, slime.y).project(this.camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const screenX = ((projected.x + 1) / 2) * bounds.width;
      const screenY = ((1 - projected.y) / 2) * bounds.height;
      const screenDistance = Math.hypot(clickX - screenX, clickY - screenY);
      if (screenDistance < closestScreenDistance) {
        closest = slime;
        closestScreenDistance = screenDistance;
      }
    }
    return closest;
  }

  private readonly handlePointerEnter = (event: PointerEvent): void => {
    this.cursorInside = true;
    const b = this.canvas.getBoundingClientRect();
    this.cursorScreenX = event.clientX - b.left;
    this.cursorScreenY = event.clientY - b.top;
  };

  private readonly handlePointerLeave = (): void => {
    this.cursorInside = false;
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button === 1) {
      event.preventDefault();
      this.isPanning = true;
      this.panPointerId = event.pointerId;
      this.panX = event.clientX;
      this.panY = event.clientY;
      this.canvas.style.cursor = "grabbing";
      return;
    }
    if (event.button === 2) {
      event.preventDefault();
      this.pendingRightClick = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      this.panX = event.clientX;
      this.panY = event.clientY;
      return;
    }
    if (event.button === 0) {
      this.pendingSelection = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        currentX: event.clientX,
        currentY: event.clientY,
        additive: event.shiftKey,
        modeAtPress: this.activeMode,
      };
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const b = this.canvas.getBoundingClientRect();
    this.cursorScreenX = event.clientX - b.left;
    this.cursorScreenY = event.clientY - b.top;

    if (this.pendingSelection?.pointerId === event.pointerId) {
      this.pendingSelection.currentX = event.clientX;
      this.pendingSelection.currentY = event.clientY;
      const dragDistance = Math.hypot(
        event.clientX - this.pendingSelection.startX,
        event.clientY - this.pendingSelection.startY,
      );
      if (dragDistance >= 5) this.drawSelectionBox(this.pendingSelection);
    }

    if (this.pendingRightClick?.pointerId === event.pointerId) {
      const distance = Math.hypot(event.clientX - this.pendingRightClick.x, event.clientY - this.pendingRightClick.y);
      if (distance >= 5) {
        this.pendingRightClick = null;
        this.isPanning = true;
        this.panPointerId = event.pointerId;
        this.canvas.style.cursor = "grabbing";
      }
    }
    if (!this.isPanning || this.panPointerId !== event.pointerId) return;
    const dx = event.clientX - this.panX;
    const dy = event.clientY - this.panY;
    this.panX = event.clientX;
    this.panY = event.clientY;
    const scale = this.zoomHeight * 0.0028;
    this.desiredTarget.x -= (dx * 0.707 + dy * 0.707) * scale;
    this.desiredTarget.z -= (-dx * 0.707 + dy * 0.707) * scale;
    this.desiredTarget.x = THREE.MathUtils.clamp(this.desiredTarget.x, -WORLD_X_LIMIT + 6, WORLD_X_LIMIT - 6);
    this.desiredTarget.z = THREE.MathUtils.clamp(this.desiredTarget.z, -WORLD_Y_LIMIT + 5, WORLD_Y_LIMIT - 5);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.pendingSelection?.pointerId === event.pointerId) {
      const selection = this.pendingSelection;
      this.pendingSelection = null;
      const dragDistance = Math.hypot(
        event.clientX - selection.startX,
        event.clientY - selection.startY,
      );
      this.selectionBox.hidden = true;
      if (dragDistance >= 5) {
        this.onSelectIds(
          this.findSlimesInSelection(selection.startX, selection.startY, event.clientX, event.clientY),
          selection.additive ? "add" : "replace",
        );
      } else {
        const point = this.project(event);
        if (point) {
          if (!selection.additive && selection.modeAtPress !== "command") {
            const fedWild = selection.modeAtPress === "feed" ? this.findSlimeAt(event, "wild") : null;
            this.onLeftAction(fedWild ? { x: fedWild.x, y: fedWild.y } : point);
          } else {
            const clickedColony = this.findSlimeAt(event, "colony");
            this.onSelectAt(clickedColony ? { x: clickedColony.x, y: clickedColony.y } : point, selection.additive ? "toggle" : "replace");
          }
        }
      }
    }
    if (this.pendingRightClick?.pointerId === event.pointerId) {
      const dome = this.findDomeAt(event);
      const vein = this.findVeinAt(event);
      const food = this.findFoodNodeAt(event);
      const wild = this.findSlimeAt(event, "wild", 36);
      const domeScreen = dome ? this.worldToScreen(dome.x, 0.08, dome.y) : null;
      const veinScreen = vein ? this.worldToScreen(vein.x, 0.55, vein.y) : null;
      const foodScreen = food ? this.worldToScreen(food.x, 0.35, food.y) : null;
      const wildScreen = wild ? this.worldToScreen(wild.x, 0.5, wild.y) : null;
      const domeDistance = domeScreen ? Math.hypot(event.clientX - domeScreen.x, event.clientY - domeScreen.y) : Number.POSITIVE_INFINITY;
      const veinDistance = veinScreen ? Math.hypot(event.clientX - veinScreen.x, event.clientY - veinScreen.y) : Number.POSITIVE_INFINITY;
      const foodDistance = foodScreen ? Math.hypot(event.clientX - foodScreen.x, event.clientY - foodScreen.y) : Number.POSITIVE_INFINITY;
      const wildDistance = wildScreen ? Math.hypot(event.clientX - wildScreen.x, event.clientY - wildScreen.y) : Number.POSITIVE_INFINITY;
      const targets = [
        dome ? { distance: domeDistance, point: { x: dome.x, y: dome.y } } : null,
        vein ? { distance: veinDistance, point: { x: vein.x, y: vein.y } } : null,
        food ? { distance: foodDistance, point: { x: food.x, y: food.y } } : null,
        wild ? { distance: wildDistance, point: { x: wild.x, y: wild.y } } : null,
      ].filter((target): target is { distance: number; point: WorldPoint } => target !== null)
        .sort((a, b) => a.distance - b.distance)[0];
      const point = targets?.point ?? this.project(event);
      this.pendingRightClick = null;
      if (point) this.onRightClick(point);
    }
    if (this.isPanning && this.panPointerId === event.pointerId) {
      this.isPanning = false;
      this.panPointerId = null;
      this.canvas.style.cursor = "";
    }
  };

  private drawSelectionBox(selection: NonNullable<WorldRenderer["pendingSelection"]>): void {
    const viewport = this.canvas.parentElement;
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const left = Math.min(selection.startX, selection.currentX) - bounds.left;
    const top = Math.min(selection.startY, selection.currentY) - bounds.top;
    this.selectionBox.style.left = `${left}px`;
    this.selectionBox.style.top = `${top}px`;
    this.selectionBox.style.width = `${Math.abs(selection.currentX - selection.startX)}px`;
    this.selectionBox.style.height = `${Math.abs(selection.currentY - selection.startY)}px`;
    this.selectionBox.hidden = false;
  }

  private findDomeAt(event: PointerEvent): GameState["domes"][number] | null {
    if (!this.latestState) return null;
    let closest: GameState["domes"][number] | null = null;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (const dome of this.latestState.domes) {
      const center = this.worldToScreen(dome.x, 0.08, dome.y);
      const edgeX = this.worldToScreen(dome.x + dome.radius * 1.45 + 1, 0.08, dome.y);
      const edgeY = this.worldToScreen(dome.x, 0.08, dome.y + dome.radius * 1.45 + 1);
      if (!center || !edgeX || !edgeY) continue;
      const radius = Math.max(
        Math.hypot(edgeX.x - center.x, edgeX.y - center.y),
        Math.hypot(edgeY.x - center.x, edgeY.y - center.y),
      ) + 12;
      const distance = Math.hypot(event.clientX - center.x, event.clientY - center.y);
      if (distance <= radius && distance < closestDistance) {
        closest = dome;
        closestDistance = distance;
      }
    }
    return closest;
  }

  private findVeinAt(event: PointerEvent): GameState["mineralVeins"][number] | null {
    if (!this.latestState) return null;
    let closest: GameState["mineralVeins"][number] | null = null;
    let closestDistance = 32;
    for (const vein of this.latestState.mineralVeins) {
      const center = this.worldToScreen(vein.x, 0.55, vein.y);
      if (!center) continue;
      const distance = Math.hypot(event.clientX - center.x, event.clientY - center.y);
      if (distance < closestDistance) {
        closest = vein;
        closestDistance = distance;
      }
    }
    return closest;
  }

  private findFoodNodeAt(event: PointerEvent): GameState["foodNodes"][number] | null {
    if (!this.latestState) return null;
    let closest: GameState["foodNodes"][number] | null = null;
    let closestDistance = 30;
    for (const food of this.latestState.foodNodes) {
      const center = this.worldToScreen(food.x, 0.35, food.y);
      if (!center) continue;
      const distance = Math.hypot(event.clientX - center.x, event.clientY - center.y);
      if (distance < closestDistance) {
        closest = food;
        closestDistance = distance;
      }
    }
    return closest;
  }

  private worldToScreen(x: number, y: number, z: number): { x: number; y: number } | null {
    const projected = new THREE.Vector3(x, y, z).project(this.camera);
    if (projected.z < -1 || projected.z > 1) return null;
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: bounds.left + ((projected.x + 1) / 2) * bounds.width,
      y: bounds.top + ((1 - projected.y) / 2) * bounds.height,
    };
  }

  private findSlimesInSelection(startX: number, startY: number, endX: number, endY: number): string[] {
    if (!this.latestState) return [];
    const bounds = this.canvas.getBoundingClientRect();
    const left = Math.min(startX, endX);
    const right = Math.max(startX, endX);
    const top = Math.min(startY, endY);
    const bottom = Math.max(startY, endY);
    const projected = new THREE.Vector3();
    return this.latestState.slimes
      .filter((slime) => {
        if (slime.faction !== "colony") return false;
        if (this.latestState?.explored[worldToFogIndex(slime.x, slime.y).index] !== 1) return false;
        projected.set(slime.x, 0.5, slime.y).project(this.camera);
        const x = bounds.left + ((projected.x + 1) / 2) * bounds.width;
        const y = bounds.top + ((1 - projected.y) / 2) * bounds.height;
        return x >= left && x <= right && y >= top && y <= bottom;
      })
      .map((slime) => slime.id);
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const before = this.project(event as unknown as PointerEvent);
    this.zoomHeight = THREE.MathUtils.clamp(this.zoomHeight + event.deltaY * 0.025, MIN_ZOOM, MAX_ZOOM);
    this.resize();
    if (before) {
      const after = this.project(event as unknown as PointerEvent);
      if (after) {
        this.desiredTarget.x += before.x - after.x;
        this.desiredTarget.z += before.y - after.y;
        this.desiredTarget.x = THREE.MathUtils.clamp(this.desiredTarget.x, -WORLD_X_LIMIT + 6, WORLD_X_LIMIT - 6);
        this.desiredTarget.z = THREE.MathUtils.clamp(this.desiredTarget.z, -WORLD_Y_LIMIT + 5, WORLD_Y_LIMIT - 5);
      }
    }
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    const k = event.key.toLowerCase();
    this.keys.add(k);
    if (k === "1") this.activeMode = "command";
    else if (k === "2") this.activeMode = "feed";
    else if (k === "3") this.activeMode = "build-dome";
    if (k === "r") {
      this.desiredTarget.set(-1.5, 0, -0.5);
      this.zoomHeight = DEFAULT_ZOOM;
      this.resize();
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.key.toLowerCase());
  };
}
