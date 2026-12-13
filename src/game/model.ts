export type SlimeElement =
  | "neutral"
  | "fire"
  | "ice"
  | "glow"
  | "acid"
  | "magma"
  | "flash";

export type SlimeConsistency = "shield" | "slippery" | "gelatin";
export type SlimeFaction = "colony" | "wild";
export type BiomeId = "meadow" | "ember" | "frost" | "glow-caves" | "swamp";
export type BiomeHazard = "none" | "heat" | "cold" | "acid" | "darkness";
export type CommandMode = "command" | "feed" | "build-dome" | "rally-all";

export type SlimeOrder =
  | "idle"
  | "wander"
  | "move"
  | "return-home"
  | "harvest-food"
  | "mine-vein"
  | "socialize"
  | "seek-slime"
  | "flee-hazard";

export type SlimeReaction =
  | "calm"
  | "curious"
  | "eating"
  | "playful"
  | "dividing"
  | "fusing"
  | "hatching"
  | "attacking"
  | "hurt"
  | "hardened"
  | "steaming"
  | "chilled"
  | "tamed";

export type PatchType = "scorch" | "frost" | "acid-pool" | "steam" | "glow-spore";

export interface WorldPoint {
  x: number;
  y: number;
}

export interface SlimeGenome {
  mobility: number;
  heatTolerance: number;
  coldTolerance: number;
  acidTolerance: number;
  luminescence: number;
}

export interface SlimeSpeciesRecord {
  id: string;
  element: SlimeElement;
  consistency: SlimeConsistency;
  genome: SlimeGenome;
  specimenIds: string[];
  habitats: string[];
  parentSpeciesIds: string[];
  generation: number;
  firstObservedAt: number;
}

export interface BiomeZone extends WorldPoint {
  id: BiomeId;
  name: string;
  radius: number;
  baseTempC: number;
  nativeElements: readonly SlimeElement[];
  hazard: BiomeHazard;
  color: number;
  groundColor: number;
}

export interface BiocupolaState extends WorldPoint {
  id: string;
  biomeId: BiomeId;
  name: string;
  radius: number;
  built: boolean;
  buildProgress: number; // 0..1
  costMinerals: number;
}

export interface FoodNode extends WorldPoint {
  id: string;
  kind: "nectar" | "protein-mushroom";
  amount: number;
  maxAmount: number;
  regrows: boolean;
}

export interface CliffSegment {
  id: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  thickness: number;
}

export interface MineralVein extends WorldPoint {
  id: string;
  name: string;
  amount: number;
  maxAmount: number;
  depleted: boolean;
}

export interface EnvironmentPatch extends WorldPoint {
  id: string;
  type: PatchType;
  radius: number;
  intensity: number; // 0..1
  timeRemaining: number;
  duration: number;
}

export interface ReactionBurst extends WorldPoint {
  id: string;
  kind: "steam" | "splash" | "fusion" | "tame" | "divide" | "spark" | "order";
  color: number;
  intensity: number;
  timeRemaining: number;
  duration: number;
}

export interface CombatProjectile extends WorldPoint {
  id: string;
  targetId: string;
  element: SlimeElement;
  velocityX: number;
  velocityY: number;
  radius: number;
  damage: number;
  life: number;
  duration: number;
}

export interface SlimeState {
  id: string;
  label: string;
  faction: SlimeFaction;
  element: SlimeElement;
  consistency: SlimeConsistency;
  genome: SlimeGenome;
  speciesId: string;
  parentSpeciesIds: string[];
  x: number;
  y: number;
  velocityX: number;
  velocityY: number;
  targetX: number;
  targetY: number;
  homeX: number;
  homeY: number;
  moveTargetX: number;
  moveTargetY: number;
  order: SlimeOrder;
  orderTargetId: string | null;
  reaction: SlimeReaction;
  reactionTime: number;
  energy: number;       // 0..1
  cargoMinerals: number;
  growth: number;       // 0..1 age and body size; separate from reproduction
  birthOffsetX: number;
  birthOffsetY: number;
  tameProgress: number; // 0..1 for wild slimes
  viscosity: number;
  localTempC: number;
  solidification: number;
  liquefaction: number;
  agitation: number;
  impact: number;
  impactX: number;
  impactY: number;
  pulsePhase: number;
  decisionTimer: number;
  decisionCount: number;
  socialCooldown: number;
  baitCalmRemaining: number;
  patchCooldown: number;
  selected: boolean;
  generation: number;
}

export interface GameInput {
  modeSelected: CommandMode | null;
  selectionMode: "replace" | "add" | "toggle" | null;
  selectIds: string[] | null;
  selectAt: WorldPoint | null;
  rightClickAt: WorldPoint | null;
  leftActionAt: WorldPoint | null;
  breedSelected: boolean;
  triggerFuse: boolean;
  retreatAll: boolean;
}

export type JournalCategory = "location" | "species" | "recruitment" | "research" | "ecology" | "logistics";

export interface JournalEntry {
  id: string;
  text: string;
  seconds: number;
  category?: JournalCategory;
  location?: WorldPoint;
  specimenId?: string;
  speciesId?: string;
}

export interface BarrierState extends WorldPoint {
  id: string;
  name: string;
  kind: "ice-wall" | "rock-wall";
  radius: number;
  integrity: number; // 1 -> 0 cleared
  cleared: boolean;
}

export interface DroppedFood extends WorldPoint {
  id: string;
  amount: number;
  targetSlimeId?: string;
}

export interface GameState {
  slimes: SlimeState[];
  domes: BiocupolaState[];
  cliffs: CliffSegment[];
  barriers: BarrierState[];
  foodNodes: FoodNode[];
  mineralVeins: MineralVein[];
  patches: EnvironmentPatch[];
  bursts: ReactionBurst[];
  projectiles: CombatProjectile[];
  droppedFood: DroppedFood[];
  explored: Uint8Array;
  exploredCount: number;
  recruitmentTargetId: string | null;
  commandMode: CommandMode;
  minerals: number;
  nutrients: number;
  fusionsCount: number;
  tamedCount: number;
  divisionsCount: number;
  elapsedSeconds: number;
  message: string;
  messageTimeRemaining: number;
  journal: JournalEntry[];
  discoveredLaws: string[];
  discoveredLocations: string[];
  speciesRegistry: SlimeSpeciesRecord[];
  completedGoals: string[];
  establishedBiomes: Exclude<BiomeId, "meadow">[];
  victoryAchieved: boolean;
  sequence: number;
}
