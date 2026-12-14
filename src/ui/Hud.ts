import {
  BREED_COST_NUTRIENTS,
  BIOME_ZONES,
  CONSISTENCY_LABELS,
  DOME_BUILD_CREW_RADIUS,
  DOME_BUILD_CREW_SIZE,
  DOME_BUILD_COST_MINERALS,
  DOME_SAFE_RADIUS,
  ELEMENT_COLORS,
  ELEMENT_LABELS,
  FEED_COST_NUTRIENTS,
  FOG_COLS,
  FOG_ROWS,
  RECRUITMENT_BAIT_APPROACH_RANGE,
  SLIME_CARGO_MINERALS,
  SLIME_CRITICAL_ENERGY,
  WORLD_X_LIMIT,
  WORLD_Y_LIMIT,
  worldToFogIndex,
} from "../game/gameConfig";
import type { CommandMode, GameState, JournalCategory, SlimeElement, WorldPoint } from "../game/model";
import { BIOME_NATIVE_ELEMENTS, getBiomeSettlementStatuses } from "../game/restoration";
import { getCampaignObjective } from "../game/objectives";
import { getGenomeTraits } from "../game/genetics";
import { getFieldResearchStatus } from "../game/research";
import { filterSpeciesRecords } from "./speciesCatalog";
import "./hud.css";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const GOALS: readonly { id: string; label: string; reward: string }[] = [
  { id: "explore-20", label: "Explorar 20% del mapa", reward: "+12 Nutr." },
  { id: "tame-1", label: "Reclutar un slime salvaje", reward: "+12 Min." },
  { id: "victory", label: "Completar el Atlas de Campo", reward: "Especies nativas + híbrido" },
];

const OBJECTIVE_STAGES: Readonly<Record<ReturnType<typeof getCampaignObjective>["stage"], { icon: string; label: string }>> = {
  retreat: { icon: "!", label: "REPLIEGUE" },
  mine: { icon: "◇", label: "RECOLECCIÓN" },
  deliver: { icon: "⇧", label: "ENTREGA" },
  "explore-biome": { icon: "⌖", label: "EXPLORACIÓN" },
  recruit: { icon: "✦", label: "RECLUTAMIENTO" },
  "stage-team": { icon: "◎", label: "PREPARACIÓN" },
  build: { icon: "⌂", label: "CONSTRUCCIÓN" },
  escort: { icon: "➜", label: "ESCOLTA" },
  sustain: { icon: "✳", label: "ABASTECIMIENTO" },
  hybridize: { icon: "✧", label: "CRÍA" },
  complete: { icon: "✓", label: "COMPLETADO" },
};

const ORDER_LABELS: Record<GameState["slimes"][number]["order"], string> = {
  idle: "Esperando orden",
  wander: "Deambulando",
  move: "Explorando",
  "return-home": "Volviendo con la carga",
  "harvest-food": "Recolectando alimento",
  "mine-vein": "Extrayendo minerales",
  socialize: "Interactuando",
  "seek-slime": "Siguiendo slime",
  "flee-hazard": "Evitando peligro",
};

type FieldSection = "journal" | "roster" | "species";
type JournalFilter = "all" | "species" | "locations" | "expedition" | "specimen";

const FIELD_SECTIONS: readonly { id: FieldSection; icon: string; label: string; title: string }[] = [
  { id: "journal", icon: "▤", label: "Diario", title: "Diario de campo" },
  { id: "roster", icon: "◉", label: "Equipo", title: "Equipo de campo" },
  { id: "species", icon: "✧", label: "Especies", title: "Registro biológico" },
];

const JOURNAL_FILTERS: readonly { id: JournalFilter; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "species", label: "Especies" },
  { id: "locations", label: "Lugares" },
  { id: "expedition", label: "Expedición" },
  { id: "specimen", label: "Ejemplar" },
];

const JOURNAL_CATEGORY_LABELS: Readonly<Record<JournalCategory, string>> = {
  location: "Lugar",
  species: "Biología",
  recruitment: "Reclutamiento",
  research: "Investigación",
  ecology: "Ecología",
  logistics: "Logística",
};

function journalCategory(entry: GameState["journal"][number]): JournalCategory {
  return entry.category ?? "ecology";
}

function journalMatchesFilter(entry: GameState["journal"][number], filter: JournalFilter): boolean {
  const category = journalCategory(entry);
  if (filter === "all") return true;
  if (filter === "species") return category === "species";
  if (filter === "locations") return category === "location";
  if (filter === "specimen") return true;
  return category !== "species" && category !== "location";
}

function formatJournalTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

const CONSISTENCY_ORB_ELASTICITY: Readonly<Record<GameState["slimes"][number]["consistency"], number>> = {
  shield: 0.55,
  slippery: 0.9,
  gelatin: 1.35,
};

const GENOME_STATS = [
  { key: "mobility", label: "Movilidad", shortLabel: "MOV" },
  { key: "heatTolerance", label: "Tolerancia al calor", shortLabel: "CAL" },
  { key: "coldTolerance", label: "Tolerancia al frío", shortLabel: "FRÍ" },
  { key: "acidTolerance", label: "Tolerancia al ácido", shortLabel: "ÁCI" },
  { key: "luminescence", label: "Luminosidad", shortLabel: "LUZ" },
] as const;

export class Hud {
  private readonly root: HTMLElement;
  private readonly objectivesPanel: HTMLElement;
  private readonly objectivesToggle: HTMLButtonElement;
  private readonly statsText: HTMLElement;
  private readonly exploreFill: HTMLElement;
  private readonly campaignDetails: HTMLDetailsElement;
  private readonly campaignSummary: HTMLElement;
  private readonly goalsList: HTMLElement;
  private readonly mission: HTMLElement;
  private readonly missionIcon: HTMLElement;
  private readonly missionStage: HTMLElement;
  private readonly missionProgress: HTMLElement;
  private readonly missionTitle: HTMLElement;
  private readonly missionGuidance: HTMLElement;
  private readonly missionProgressFill: HTMLElement;
  private readonly missionProgressText: HTMLElement;
  private readonly missionOrderButton: HTMLButtonElement;
  private readonly missionFocusButton: HTMLButtonElement;
  private readonly goalItems = new Map<string, HTMLButtonElement>();
  private readonly fieldPanel: HTMLElement;
  private readonly fieldPanelTitle: HTMLElement;
  private readonly fieldButtons = new Map<FieldSection, HTMLButtonElement>();
  private readonly fieldBadges = new Map<FieldSection, HTMLElement>();
  private readonly fieldSections = new Map<FieldSection, HTMLElement>();
  private readonly speciesSummary: HTMLElement;
  private readonly speciesSearch: HTMLInputElement;
  private readonly speciesElementFilter: HTMLSelectElement;
  private readonly speciesList: HTMLElement;
  private readonly journalSummary: HTMLElement;
  private readonly journalSearch: HTMLInputElement;
  private readonly journalFilterButtons = new Map<JournalFilter, HTMLButtonElement>();
  private readonly rosterSummary: HTMLElement;
  private readonly rosterList: HTMLElement;
  private readonly message: HTMLElement;
  private readonly logList: HTMLElement;
  private readonly minimap: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly unitCard: HTMLElement;
  private readonly modeButtons = new Map<CommandMode, HTMLButtonElement>();
  private lastJournalSignature = "";
  private lastJournalEntries: GameState["journal"] | null = null;
  private lastSpeciesSignature = "";
  private lastRosterSignature = "";
  private lastState: GameState | null = null;
  private activeObjective: ReturnType<typeof getCampaignObjective> | null = null;
  private missionOrderAction: "Acercar" | "Cebo" | "Vincular" | "Enviar" | "Reunir" | "Construir" | "Sin Nutr." = "Enviar";
  private activeFieldSection: FieldSection | null = null;
  private activeJournalFilter: JournalFilter = "all";
  private activeJournalSpecimenId: string | null = null;

  constructor(
    container: HTMLElement,
    private readonly onSelectMode: (mode: CommandMode) => void,
    private readonly onBreed: () => void,
    private readonly onRetreat: () => void,
    private readonly onFuse: () => void,
    private readonly onMinimapJump: (pt: WorldPoint) => void,
    private readonly onApproachTarget: (pt: WorldPoint) => void,
    private readonly onFeedTarget: (pt: WorldPoint) => void,
    private readonly onGatherCrew: (pt: WorldPoint) => void,
    private readonly onBuildTarget: (pt: WorldPoint) => void,
    private readonly onSelectSlimes: (ids: string[], mode: "replace" | "add" | "toggle") => void,
    private readonly onSetFogOfWarEnabled: (enabled: boolean) => void,
  ) {
    this.root = el("aside", "bv-hud");

    // TOP-LEFT: Resources, current expedition and campaign roadmap
    const topLeft = el("section", "bv-panel bv-top-left");
    this.objectivesPanel = topLeft;
    topLeft.classList.add("is-compact");
    const objectivesHeading = el("div", "bv-objectives-heading");
    const objectivesToggle = el("button", "bv-objectives-toggle");
    this.objectivesToggle = objectivesToggle;
    objectivesToggle.type = "button";
    objectivesToggle.setAttribute("aria-controls", "bv-objective-stats bv-objective-exploration-progress bv-objective-guidance bv-objective-campaign");
    objectivesToggle.setAttribute("aria-expanded", "false");
    objectivesToggle.setAttribute("aria-label", "Mostrar detalles de objetivos");
    objectivesToggle.title = "Mostrar detalles de objetivos";
    objectivesToggle.addEventListener("click", () => {
      const expanded = topLeft.classList.contains("is-compact");
      if (expanded) this.setFieldSection(null);
      this.setObjectivesExpanded(expanded);
    });
    objectivesHeading.append(
      el("h2", "bv-title", "Objetivos de colonia"),
      el("span", "bv-objectives-badge", "ATLAS"),
      objectivesToggle,
    );
    topLeft.append(objectivesHeading);
    this.statsText = el("div", "bv-stats");
    this.statsText.id = "bv-objective-stats";
    const prog = el("div", "bv-progress");
    prog.id = "bv-objective-exploration-progress";
    this.exploreFill = el("span", "bv-progress-fill");
    prog.append(this.exploreFill);

    this.mission = el("section", "bv-mission");
    const missionHeading = el("div", "bv-mission-heading");
    this.missionIcon = el("span", "bv-mission-icon");
    this.missionIcon.setAttribute("aria-hidden", "true");
    missionHeading.append(this.missionIcon, el("p", "bv-mission-kicker", "OBJETIVO ACTUAL"));
    this.missionStage = el("span", "bv-mission-stage");
    missionHeading.append(this.missionStage);
    this.missionTitle = el("h3", "bv-mission-title");
    this.missionGuidance = el("p", "bv-mission-guidance");
    this.missionGuidance.id = "bv-objective-guidance";
    this.missionProgress = el("div", "bv-mission-progress");
    this.missionProgress.setAttribute("role", "progressbar");
    this.missionProgress.setAttribute("aria-label", "Progreso del objetivo actual");
    this.missionProgress.setAttribute("aria-valuemin", "0");
    this.missionProgress.setAttribute("aria-valuemax", "100");
    this.missionProgressFill = el("span", "bv-mission-progress-fill");
    this.missionProgress.append(this.missionProgressFill);
    this.missionProgressText = el("span", "bv-mission-progress-text");
    this.missionOrderButton = el("button", "bv-mission-order", "Enviar");
    this.missionOrderButton.type = "button";
    this.missionOrderButton.addEventListener("click", () => {
      const target = this.activeObjective?.targetPoint;
      if (!target) return;
      if (this.missionOrderAction === "Cebo") this.onFeedTarget(target);
      else if (this.missionOrderAction === "Reunir") this.onGatherCrew(target);
      else if (this.missionOrderAction === "Construir") this.onBuildTarget(target);
      else this.onApproachTarget(target);
    });
    this.missionFocusButton = el("button", "bv-mission-focus", "Localizar objetivo");
    this.missionFocusButton.type = "button";
    this.missionFocusButton.addEventListener("click", () => {
      if (this.activeObjective?.targetPoint) this.onMinimapJump(this.activeObjective.targetPoint);
    });
    const missionFooter = el("div", "bv-mission-footer");
    missionFooter.append(this.missionProgress, this.missionProgressText, this.missionOrderButton, this.missionFocusButton);
    this.mission.append(missionHeading, this.missionTitle, this.missionGuidance, missionFooter);

    this.goalsList = el("div", "bv-goals");
    for (const g of GOALS) {
      this.ensureGoalItem(g.id, `${g.label} (${g.reward})`);
    }

    const campaignDetails = el("details", "bv-campaign-details");
    this.campaignDetails = campaignDetails;
    campaignDetails.id = "bv-objective-campaign";
    this.campaignSummary = el("summary", "bv-campaign-summary");
    campaignDetails.append(this.campaignSummary, this.goalsList);

    topLeft.append(this.statsText, prog, this.mission, campaignDetails);
    this.root.append(topLeft);

    // TOP-RIGHT: compact field journal navigation
    const fieldNav = el("nav", "bv-panel bv-field-nav");
    fieldNav.setAttribute("aria-label", "Secciones del diario de campo");
    const fieldPanel = el("section", "bv-panel bv-journal");
    fieldPanel.id = "bv-field-panel";
    fieldPanel.setAttribute("aria-labelledby", "bv-field-panel-title");
    fieldPanel.hidden = true;
    this.fieldPanel = fieldPanel;
    const panelHeader = el("div", "bv-journal-header");
    this.fieldPanelTitle = el("h3", "bv-journal-title");
    this.fieldPanelTitle.id = "bv-field-panel-title";
    const closeFieldPanel = el("button", "bv-field-close", "×");
    closeFieldPanel.type = "button";
    closeFieldPanel.setAttribute("aria-label", "Cerrar panel del diario de campo");
    closeFieldPanel.addEventListener("click", () => {
      const activeSection = this.activeFieldSection;
      this.setFieldSection(null);
      if (activeSection) this.fieldButtons.get(activeSection)?.focus();
    });
    panelHeader.append(this.fieldPanelTitle, closeFieldPanel);
    fieldPanel.append(panelHeader);

    for (const section of FIELD_SECTIONS) {
      const button = el("button", "bv-field-button");
      button.type = "button";
      button.setAttribute("aria-controls", "bv-field-panel");
      button.setAttribute("aria-expanded", "false");
      button.title = `Abrir ${section.label.toLowerCase()}`;
      button.append(
        el("span", "bv-field-icon", section.icon),
        el("span", "bv-field-label", section.label),
      );
      const badge = el("span", "bv-field-badge", "0");
      badge.setAttribute("aria-hidden", "true");
      button.append(badge);
      button.addEventListener("click", () => this.setFieldSection(
        this.activeFieldSection === section.id ? null : section.id,
      ));
      fieldNav.append(button);
      this.fieldButtons.set(section.id, button);
      this.fieldBadges.set(section.id, badge);
    }
    const fogToggle = el("button", "bv-field-button bv-fog-toggle");
    fogToggle.type = "button";
    fogToggle.setAttribute("aria-pressed", "false");
    fogToggle.setAttribute("aria-label", "Niebla de guerra");
    fogToggle.title = "Activa para ocultar el terreno no explorado";
    fogToggle.append(
      el("span", "bv-field-icon", "◒"),
      el("span", "bv-field-label", "Niebla de guerra"),
    );
    fogToggle.addEventListener("click", () => {
      const enabled = fogToggle.getAttribute("aria-pressed") !== "true";
      fogToggle.setAttribute("aria-pressed", String(enabled));
      fogToggle.classList.toggle("is-active", enabled);
      this.onSetFogOfWarEnabled(enabled);
    });
    fieldNav.append(fogToggle);
    this.root.append(fieldNav);

    const journalSection = el("section", "bv-field-section");
    journalSection.setAttribute("aria-label", "Descubrimientos recientes");
    this.journalSummary = el("p", "bv-journal-summary");
    const journalControls = el("div", "bv-journal-controls");
    this.journalSearch = el("input", "bv-journal-search");
    this.journalSearch.type = "search";
    this.journalSearch.placeholder = "Buscar hallazgo o evento";
    this.journalSearch.setAttribute("aria-label", "Buscar en el diario de campo");
    this.journalSearch.addEventListener("input", () => {
      if (this.lastState) this.renderJournal(this.lastState);
    });
    const journalFilters = el("div", "bv-journal-filters");
    for (const filter of JOURNAL_FILTERS) {
      const button = el("button", "bv-journal-filter", filter.label);
      button.type = "button";
      button.disabled = filter.id === "specimen";
      button.setAttribute("aria-pressed", String(filter.id === this.activeJournalFilter));
      button.addEventListener("click", () => {
        if (filter.id === "specimen" && !this.activeJournalSpecimenId) return;
        if (filter.id !== "specimen") this.activeJournalSpecimenId = null;
        this.activeJournalFilter = filter.id;
        for (const [id, filterButton] of this.journalFilterButtons) {
          filterButton.disabled = id === "specimen" && !this.activeJournalSpecimenId;
          filterButton.setAttribute("aria-pressed", String(id === this.activeJournalFilter));
        }
        if (this.lastState) this.renderJournal(this.lastState);
      });
      this.journalFilterButtons.set(filter.id, button);
      journalFilters.append(button);
    }
    journalControls.append(this.journalSearch, journalFilters);
    this.logList = el("div", "bv-journal-list");
    journalSection.append(this.journalSummary, journalControls, this.logList);
    fieldPanel.append(journalSection);
    this.fieldSections.set("journal", journalSection);

    const rosterSection = el("section", "bv-field-section");
    this.rosterSummary = el("p", "bv-roster-summary", "Equipo de campo");
    this.rosterList = el("div", "bv-roster-list");
    rosterSection.append(this.rosterSummary, this.rosterList);
    fieldPanel.append(rosterSection);
    this.fieldSections.set("roster", rosterSection);

    const speciesSection = el("section", "bv-field-section");
    this.speciesSummary = el("p", "bv-species-summary", "Registro de slimes");
    const speciesControls = el("div", "bv-species-controls");
    this.speciesSearch = el("input", "bv-species-search");
    this.speciesSearch.type = "search";
    this.speciesSearch.placeholder = "Buscar especie, rasgo o hábitat";
    this.speciesSearch.setAttribute("aria-label", "Buscar especies por elemento, rasgo o hábitat");
    this.speciesSearch.addEventListener("input", () => {
      if (this.lastState) this.renderSpeciesRegistry(this.lastState);
    });
    this.speciesElementFilter = el("select", "bv-species-filter");
    this.speciesElementFilter.setAttribute("aria-label", "Filtrar especies por elemento");
    const allElements = el("option", undefined, "Todos los elementos");
    allElements.value = "";
    this.speciesElementFilter.append(allElements);
    for (const [element, label] of Object.entries(ELEMENT_LABELS)) {
      const option = el("option", undefined, label);
      option.value = element;
      this.speciesElementFilter.append(option);
    }
    this.speciesElementFilter.addEventListener("change", () => {
      if (this.lastState) this.renderSpeciesRegistry(this.lastState);
    });
    speciesControls.append(this.speciesSearch, this.speciesElementFilter);
    this.speciesList = el("div", "bv-species-list");
    speciesSection.append(this.speciesSummary, speciesControls, this.speciesList);
    fieldPanel.append(speciesSection);
    this.fieldSections.set("species", speciesSection);
    this.root.append(fieldPanel);
    this.root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.activeFieldSection) {
        const activeSection = this.activeFieldSection;
        this.setFieldSection(null);
        this.fieldButtons.get(activeSection)?.focus();
      } else if (event.key === "Escape" && !this.objectivesPanel.classList.contains("is-compact")) {
        this.setObjectivesExpanded(false);
        this.objectivesToggle.focus();
      }
    });

    // Selected Slime Card (above command dock)
    this.unitCard = el("div", "bv-panel bv-unit-card");
    this.unitCard.hidden = true;
    this.root.append(this.unitCard);

    // Transient message
    const msgWrap = el("div", "bv-panel bv-message");
    this.message = el("p", "bv-message-text");
    msgWrap.append(this.message);
    this.root.append(msgWrap);

    // BOTTOM-LEFT: Interactive Mini-Map
    const mapWrap = el("div", "bv-panel bv-minimap-wrap");
    mapWrap.append(el("p", "bv-minimap-title", "EXPLORACIÓN"));
    this.minimap = el("canvas", "bv-minimap");
    this.minimap.width = 210;
    this.minimap.height = 150;
    const ctx = this.minimap.getContext("2d");
    if (!ctx) throw new Error("No se pudo crear el minimapa.");
    this.minimapCtx = ctx;
    this.minimap.addEventListener("pointerdown", this.handleMinimapClick);
    mapWrap.append(this.minimap, el("p", "bv-minimap-legend", "⌂ refugio · ◇ plaza · ◆ mineral · ● slime"));
    this.root.append(mapWrap);

    // BOTTOM-CENTER: 6-button AoE Colony Command Card
    const dock = el("nav", "bv-panel bv-dock");
    const actions: Array<{
      mode?: CommandMode;
      key: string;
      icon: string;
      label: string;
      cost: string;
      title?: string;
      action?: () => void;
    }> = [
      { mode: "command", key: "1", icon: "➜", label: "Ordenar", cost: "Clic der." },
      {
        mode: "feed",
        key: "2",
        icon: "✦",
        label: "Alimentar",
        cost: `${FEED_COST_NUTRIENTS} Nutr.`,
        title: "Pulsa 2 y haz clic cerca del salvaje para calmarlo; después haz clic derecho en él para asignar un reclutador.",
      },
      { mode: "build-dome", key: "3", icon: "⌂", label: "Biocúpula", cost: `${DOME_BUILD_COST_MINERALS} Min.`, title: "Construye en una plaza explorada; requiere dos slimes de colonia cerca." },
      { key: "4", icon: "⊕", label: "Criar", cost: `${BREED_COST_NUTRIENTS} Nutr.`, action: () => this.onBreed() },
      { key: "5", icon: "◎", label: "Retirada", cost: "Todas", action: () => this.onRetreat() },
      { key: "6", icon: "◈", label: "Cruzar genes", cost: "10 Nutr.", title: "Selecciona progenitores de especies distintas para el Atlas; no consume a los padres.", action: () => this.onFuse() },
    ];
    for (const a of actions) {
      const btn = el("button", "bv-btn");
      btn.type = "button";
      if (a.title) btn.title = a.title;
      btn.append(
        el("kbd", "bv-btn-key", a.key),
        el("span", "bv-btn-icon", a.icon),
        el("span", "bv-btn-label", a.label),
        el("span", "bv-btn-cost", a.cost),
      );
      if (a.mode) {
        btn.addEventListener("click", () => this.onSelectMode(a.mode!));
        this.modeButtons.set(a.mode, btn);
      } else if (a.action) {
        btn.addEventListener("click", a.action);
      }
      dock.append(btn);
    }
    this.root.append(dock);
    container.append(this.root);
  }

  update(state: GameState, camTarget: WorldPoint): void {
    this.lastState = state;
    const colony = state.slimes.filter((s) => s.faction === "colony").length;
    const domesBuilt = state.domes.filter((d) => d.built).length;
    const establishedCount = state.establishedBiomes.length;
    const settlementStatuses = getBiomeSettlementStatuses(state);
    const settlementTotal = settlementStatuses.length;
    const fieldResearch = getFieldResearchStatus(state);
    const pct = Math.round((state.exploredCount / (FOG_COLS * FOG_ROWS)) * 100);

    this.statsText.textContent =
      `Nutr.: ${Math.floor(state.nutrients)} · Min.: ${Math.floor(state.minerals)} · ` +
      `Colonia: ${colony} · Cúpulas: ${domesBuilt}/${state.domes.length} · ` +
      `Puestos: ${establishedCount}/${settlementTotal} · Expl.: ${pct}%`;
    this.exploreFill.style.width = `${pct}%`;
    this.updateRoster(state);
    this.updateSpeciesRegistry(state);
    this.updateJournal(state);
    this.fieldBadges.get("journal")!.textContent = String(state.journal.length);
    this.fieldBadges.get("roster")!.textContent = String(colony);
    this.fieldBadges.get("species")!.textContent = String(state.speciesRegistry.length);

    const objective = getCampaignObjective(state);
    this.activeObjective = objective;
    const objectiveStage = OBJECTIVE_STAGES[objective.stage];
    this.mission.dataset.stage = objective.stage;
    this.missionIcon.textContent = objectiveStage.icon;
    this.missionStage.textContent = objectiveStage.label;
    this.missionTitle.textContent = objective.title;
    this.missionGuidance.textContent = objective.guidance;
    const progressPercent = Math.max(0, Math.min(100, objective.current / Math.max(1, objective.target) * 100));
    this.missionProgressFill.style.width = `${progressPercent}%`;
    const progressText = objective.progressLabel === "confianza"
      ? `${Math.round(objective.current * 100)}% de confianza`
      : objective.progressLabel === "energía"
        ? `${Math.round(objective.current * 100)}% energía`
        : `${Math.floor(objective.current)} / ${objective.target} ${objective.progressLabel}`;
    this.missionProgressText.textContent = progressText;
    this.missionProgress.setAttribute("aria-valuenow", String(Math.round(progressPercent)));
    this.missionProgress.setAttribute("aria-valuetext", progressText);
    const recruitmentTarget = objective.stage === "recruit" && objective.targetPoint
      ? state.slimes.filter((slime) => slime.faction === "wild")
        .sort((a, b) =>
          Math.hypot(a.x - objective.targetPoint!.x, a.y - objective.targetPoint!.y) -
          Math.hypot(b.x - objective.targetPoint!.x, b.y - objective.targetPoint!.y),
        )[0]
      : null;
    const recruitmentCrew = state.slimes.filter((slime) => slime.faction === "colony" && slime.selected);
    const hasApproachedRecruit = recruitmentTarget && recruitmentCrew.some((slime) =>
      Math.hypot(slime.x - recruitmentTarget.x, slime.y - recruitmentTarget.y) <= RECRUITMENT_BAIT_APPROACH_RANGE,
    );
    const crewAtTarget = objective.targetPoint
      ? state.slimes.filter((slime) => slime.faction === "colony" &&
        Math.hypot(slime.x - objective.targetPoint!.x, slime.y - objective.targetPoint!.y) <= DOME_BUILD_CREW_RADIUS).length
      : 0;
    const needsAssembly = (objective.stage === "explore-biome" || objective.stage === "stage-team") &&
      crewAtTarget < DOME_BUILD_CREW_SIZE;
    const orderAction: Hud["missionOrderAction"] = objective.stage === "build"
      ? crewAtTarget >= DOME_BUILD_CREW_SIZE ? "Construir" : "Reunir"
      : needsAssembly
        ? "Reunir"
        : objective.stage === "recruit"
        ? recruitmentTarget?.baitCalmRemaining
          ? hasApproachedRecruit ? "Vincular" : "Acercar"
          : hasApproachedRecruit
            ? state.nutrients >= FEED_COST_NUTRIENTS ? "Cebo" : "Sin Nutr."
            : "Acercar"
        : "Enviar";
    this.missionOrderAction = orderAction;
    this.missionOrderButton.dataset.action = orderAction;
    const orderLabel = objective.targetPoint
      ? orderAction === "Cebo"
        ? `Dejar ${FEED_COST_NUTRIENTS} nutrientes junto a ${objective.targetLabel}`
        : orderAction === "Reunir"
          ? `Reunir la cuadrilla en ${objective.targetLabel}`
        : `${orderAction} ${objective.targetLabel}`
      : "Sin destino para ordenar";
    this.missionOrderButton.disabled = !objective.targetPoint || orderAction === "Sin Nutr.";
    this.missionOrderButton.textContent = orderAction;
    this.missionOrderButton.setAttribute("aria-label", orderLabel);
    this.missionOrderButton.title = orderLabel;
    this.missionFocusButton.disabled = !objective.targetPoint;
    const focusLabel = objective.targetPoint
      ? "⌖ Localizar"
      : objective.stage === "complete" ? "Atlas completado" : "Sin destino pendiente";
    const accessibleFocusLabel = objective.targetPoint
      ? `Localizar ${objective.targetLabel}`
      : focusLabel;
    this.missionFocusButton.textContent = focusLabel;
    this.missionFocusButton.setAttribute("aria-label", accessibleFocusLabel);
    this.missionFocusButton.title = accessibleFocusLabel;
    const optionalGoals = GOALS.filter((goal) => goal.id !== "victory");
    const completedOptionalGoals = optionalGoals.filter((goal) => state.completedGoals.includes(goal.id)).length + establishedCount;
    this.campaignSummary.textContent =
      `Metas ${completedOptionalGoals}/${optionalGoals.length + settlementTotal} · ` +
      `Atlas ${fieldResearch.recordedHabitats}/${fieldResearch.habitats.length} · ` +
      `híbrido ${fieldResearch.hasHybrid ? "✓" : "○"}`;

    for (const g of GOALS) {
      const item = this.goalItems.get(g.id);
      if (!item) continue;
      const done = state.completedGoals.includes(g.id);
      item.classList.toggle("is-done", done);
      if (g.id === "victory") {
        item.textContent = `${done ? "✓" : "○"} ${g.label} ` +
          `(${fieldResearch.recordedHabitats}/${fieldResearch.habitats.length} nativas · ${fieldResearch.hasHybrid ? "híbrido ✓" : "falta híbrido"})`;
      } else {
        item.textContent = `${done ? "✓" : "○"} ${g.label} (${g.reward})`;
      }
    }

    for (const settlement of settlementStatuses) {
      const id = `settle-${settlement.biomeId}`;
      const item = this.ensureGoalItem(id, settlement.name);
      const done = state.establishedBiomes.includes(settlement.biomeId);
      const requirements = [
        `${settlement.domeBuilt ? "✓" : "○"} cúpula`,
        `${settlement.adaptedColony ? "✓" : "○"} slime afín`,
        `${settlement.regenerativeFood ? "✓" : "○"} alimento`,
        `${fieldResearch.habitats.find((habitat) => habitat.biomeId === settlement.biomeId)?.nativeRecorded ? "✓" : "○"} registro`,
      ];
      const nativeElements = BIOME_NATIVE_ELEMENTS[settlement.biomeId]
        .map((element) => ELEMENT_LABELS[element])
        .join(" / ");
      item.classList.toggle("is-done", done);
      item.textContent = `${done ? "✓" : "○"} ${settlement.name}: ${requirements.join(" · ")}`;
      item.title = `Requiere cúpula, slime de ${nativeElements} dentro del refugio y alimento regenerativo cercano.`;
    }

    this.message.textContent = state.message;
    this.message.parentElement?.toggleAttribute("hidden", state.message.length === 0);

    for (const [mode, btn] of this.modeButtons) {
      btn.classList.toggle("is-active", state.commandMode === mode);
    }

    const selected = state.slimes.filter((s) => s.faction === "colony" && s.selected);
    if (selected.length === 1) {
      const sel = selected[0];
      const roleTip: Record<string, string> = {
        fire: "Derrite hielo y erosiona roca",
        ice: "Congela el río y erosiona roca",
        acid: "Disuelve roca y veta 3×",
        glow: "Gran radio de niebla · erosiona roca",
        magma: "Derrite hielo y roca rápido",
        flash: "Rápido y gran visión · erosiona roca",
        neutral: sel.consistency === "shield"
          ? "Frena el río · erosiona roca"
          : sel.consistency === "slippery"
            ? "Muy rápido · erosiona roca"
            : "Recolecta néctar · erosiona roca",
      };
      this.unitCard.hidden = false;
      const task = this.describeOrder(state, sel);
      const reserve = this.countSafeReserve(state, selected);
      const energy = Math.round(sel.energy * 100);
      this.unitCard.hidden = false;
      this.unitCard.classList.toggle("is-warning", energy < 45);
      const averageEnergy = Math.round(
        selected.reduce((total, slime) => total + slime.energy, 0) / selected.length * 100,
      );
      const warning = energy < 25
        ? " · ¡Retirada urgente: tecla 5!"
        : energy < 45
          ? " · Prepara la retirada con 5"
          : "";
      this.unitCard.textContent =
        `${sel.label} · ${roleTip[sel.element] ?? ""} · Orden: ${task} · ` +
        `Energía ${energy}% · ${sel.localTempC.toFixed(0)}°C · Carga ${Math.floor(sel.cargoMinerals)}/${SLIME_CARGO_MINERALS} Min. · ` +
        `Reserva segura: ${reserve}${warning}`;
      this.unitCard.classList.toggle("is-warning", averageEnergy < 45);
    } else if (selected.length > 1) {
      const tasks = [...new Set(selected.map((slime) => this.describeOrder(state, slime)))].join(" / ");
      const roster = selected.map((slime) =>
        `${ELEMENT_LABELS[slime.element]} ${Math.round(slime.energy * 100)}%`,
      ).join(" + ");
      const reserve = this.countSafeReserve(state, selected);
      this.unitCard.hidden = false;
      const averageEnergy = Math.round(
        selected.reduce((total, slime) => total + slime.energy, 0) / selected.length * 100,
      );
      this.unitCard.classList.toggle("is-warning", averageEnergy < 45);
      const warning = averageEnergy < 25
        ? " · ¡Retirada urgente: tecla 5!"
        : averageEnergy < 45
          ? " · Prepara la retirada con 5"
          : "";
      this.unitCard.textContent =
        `${selected.length} expedicionarios (${roster}) · Energía media ${averageEnergy}% · ` +
        `Carga ${Math.floor(selected.reduce((total, slime) => total + slime.cargoMinerals, 0))} Min. · ` +
        `Órdenes: ${tasks} · Reserva segura: ${reserve}${warning}`;
    } else {
      this.unitCard.hidden = true;
      this.unitCard.classList.remove("is-warning");
    }

    this.drawMinimap(state, camTarget);
  }

  dispose(): void {
    this.root.remove();
  }

  private setFieldSection(section: FieldSection | null): void {
    if (section) this.setObjectivesExpanded(false);
    this.activeFieldSection = section;
    this.root.classList.toggle("has-active-field-section", section !== null);
    this.fieldPanel.hidden = section === null;
    this.fieldPanel.classList.toggle("is-species", section === "species");
    for (const [id, button] of this.fieldButtons) {
      const active = section === id;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-expanded", String(active));
      this.fieldSections.get(id)!.hidden = !active;
    }
    this.fieldPanelTitle.textContent = FIELD_SECTIONS.find((item) => item.id === section)?.title ?? "";
  }

  private setObjectivesExpanded(expanded: boolean): void {
    this.objectivesPanel.classList.toggle("is-compact", !expanded);
    this.root.classList.toggle("has-expanded-objectives", expanded);
    this.campaignDetails.open = expanded;
    this.objectivesToggle.setAttribute("aria-expanded", String(expanded));
    const label = expanded ? "Ocultar detalles de objetivos" : "Mostrar detalles de objetivos";
    this.objectivesToggle.setAttribute("aria-label", label);
    this.objectivesToggle.title = label;
  }

  private focusGoal(id: string): void {
    const s = this.lastState;
    if (!s) return;
    const isExplored = (point: WorldPoint): boolean =>
      s.explored[worldToFogIndex(point.x, point.y).index] === 1;
    const targetSettlement = getBiomeSettlementStatuses(s).find((status) =>
      id === `settle-${status.biomeId}` || (id === "victory" && !status.established),
    );
    if (targetSettlement) {
      const dome = s.domes.find((candidate) => candidate.biomeId === targetSettlement.biomeId);
      if (dome) this.onMinimapJump({ x: dome.x, y: dome.y });
    } else if (id === "victory") {
      const selected = s.slimes.filter((slime) => slime.faction === "colony" && slime.selected).slice(0, 2);
      const firstBuilt = s.domes.find((dome) => dome.built);
      const target = selected.length > 1
        ? { x: (selected[0].x + selected[1].x) / 2, y: (selected[0].y + selected[1].y) / 2 }
        : firstBuilt;
      if (target) this.onMinimapJump({ x: target.x, y: target.y });
    } else if (id === "tame-1") {
      const wild = s.slimes.find((o) => o.faction === "wild" && isExplored(o));
      if (wild) this.onMinimapJump({ x: wild.x, y: wild.y });
    } else if (id === "explore-20") {
      const vein = s.mineralVeins.find((v) => !v.depleted && isExplored(v));
      if (vein) this.onMinimapJump({ x: vein.x, y: vein.y });
    } else if (id === "fuse-1") {
      const fire = s.slimes.find((o) => o.element === "fire" && isExplored(o));
      if (fire) this.onMinimapJump({ x: fire.x, y: fire.y });
    }
  }

  private updateSpeciesRegistry(state: GameState): void {
    const signature = state.speciesRegistry
      .map((species) => `${species.id}:${species.specimenIds.length}:${species.generation}:${species.habitats.join(",")}`)
      .join("|") + `#${state.slimes.map((slime) => `${slime.id}:${slime.faction}`).join("|")}`;
    if (signature === this.lastSpeciesSignature) return;
    this.lastSpeciesSignature = signature;
    this.renderSpeciesRegistry(state);
  }

  private renderSpeciesRegistry(state: GameState): void {
    const records = [...state.speciesRegistry].sort((a, b) => a.firstObservedAt - b.firstObservedAt);
    const filteredRecords = filterSpeciesRecords(
      records,
      this.speciesSearch.value,
      this.speciesElementFilter.value as SlimeElement || null,
    );
    const hybridCount = records.filter((species) => species.parentSpeciesIds.length >= 2).length;
    const colonySpeciesCount = new Set(state.slimes
      .filter((slime) => slime.faction === "colony")
      .map((slime) => slime.speciesId)).size;
    this.speciesSummary.textContent =
      `Atlas · ${records.length} especies · ${hybridCount} híbridos · ${colonySpeciesCount} especies en colonia` +
      (filteredRecords.length === records.length ? "" : ` · ${filteredRecords.length} visibles`);
    this.speciesList.replaceChildren();
    const breedingGuide = el("aside", "bv-species-recipes");
    breedingGuide.append(
      el("p", "bv-species-recipe-heading", "Descubrimientos genéticos"),
      el("p", "bv-species-recipe", "Fuego + Gelatina acorazada → Magma"),
      el("p", "bv-species-recipe", "Luz Fría + Gelatina ágil → Destello"),
      el("p", "bv-species-recipe-note", "Selecciona ambos progenitores y pulsa 6 (10 nutrientes)."),
    );
    this.speciesList.append(breedingGuide);

    if (records.length === 0) {
      this.speciesList.append(el("p", "bv-species-empty", "Explora para observar y registrar especímenes."));
      return;
    }

    if (filteredRecords.length === 0) {
      this.speciesList.append(el("p", "bv-species-empty", "No hay especies que coincidan. Prueba otro término o elemento."));
      return;
    }

    for (const species of filteredRecords) {
      const entry = el("details", "bv-species-entry");
      const color = `#${ELEMENT_COLORS[species.element].toString(16).padStart(6, "0")}`;
      entry.style.setProperty("--species-color", color);

      const summary = el("summary", "bv-species-name");
      const orb = el("span", species.element === "fire" ? "bv-species-orb is-fire" : "bv-species-orb");
      orb.setAttribute("aria-hidden", "true");
      const mobility = Math.max(0, Math.min(1, species.genome.mobility));
      const luminescence = Math.max(0, Math.min(1, species.genome.luminescence));
      const elasticity = CONSISTENCY_ORB_ELASTICITY[species.consistency];
      const squash = (0.045 + mobility * 0.05) * elasticity;
      orb.style.setProperty("--orb-breath-duration", `${(3.2 - mobility * 1.6).toFixed(2)}s`);
      orb.style.setProperty("--orb-squash-x", (1 + squash).toFixed(3));
      orb.style.setProperty("--orb-squash-y", (1 - squash * 0.85).toFixed(3));
      orb.style.setProperty("--orb-brightness", (1.12 + luminescence * 0.28).toFixed(3));
      const identity = el("span", "bv-species-identity");
      identity.append(
        el("span", "bv-species-element", ELEMENT_LABELS[species.element]),
        el("span", "bv-species-kind", `${CONSISTENCY_LABELS[species.consistency]} · Gen. ${species.generation}`),
      );
      const specimenCount = el("span", "bv-species-count", String(species.specimenIds.length));
      specimenCount.setAttribute(
        "aria-label",
        `${species.specimenIds.length} ${species.specimenIds.length === 1 ? "ejemplar" : "ejemplares"}`,
      );
      const signature = el("span", "bv-species-signature");
      signature.setAttribute("role", "img");
      signature.setAttribute("aria-label", `Perfil genético: ${GENOME_STATS.map(({ key, label }) =>
        `${label} ${Math.round(species.genome[key] * 100)}%`,
      ).join(", ")}`);
      for (const { key, shortLabel, label } of GENOME_STATS) {
        const stat = el("span", "bv-species-signature-stat");
        stat.title = `${label}: ${Math.round(species.genome[key] * 100)}%`;
        stat.setAttribute("aria-hidden", "true");
        stat.style.setProperty("--trait-value", `${Math.max(0, Math.min(100, species.genome[key] * 100))}%`);
        stat.append(el("span", "bv-species-signature-label", shortLabel));
        signature.append(stat);
      }
      summary.append(orb, identity, specimenCount, signature);
      entry.append(summary);
      const traits = el("div", "bv-species-traits");
      for (const trait of getGenomeTraits(species.genome)) {
        traits.append(el("span", "bv-species-trait", trait));
      }
      entry.append(traits);
      const genome = el("div", "bv-species-genome");
      for (const { key, label } of GENOME_STATS) {
        const value = Math.round(species.genome[key] * 100);
        const stat = el("div", "bv-species-stat");
        const statLabel = el("span", "bv-species-stat-label", label);
        const meter = el("span", "bv-species-meter");
        meter.setAttribute("role", "meter");
        meter.setAttribute("aria-label", label);
        meter.setAttribute("aria-valuemin", "0");
        meter.setAttribute("aria-valuemax", "100");
        meter.setAttribute("aria-valuenow", String(value));
        const fill = el("span", "bv-species-meter-fill");
        fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
        meter.append(fill);
        stat.append(statLabel, meter, el("span", "bv-species-stat-value", `${value}%`));
        genome.append(stat);
      }
      entry.append(genome);
      entry.append(el(
        "p",
        "bv-species-meta",
        `${species.specimenIds.length} ${species.specimenIds.length === 1 ? "ejemplar observado" : "ejemplares observados"} · ` +
          `${species.habitats.join(", ") || "hábitat desconocido"}`,
      ));
      const specimens = state.slimes.filter((slime) => species.specimenIds.includes(slime.id));
      const colonySpecimens = specimens.filter((slime) => slime.faction === "colony");
      const wildSpecimens = specimens.filter((slime) => slime.faction === "wild");
      entry.append(el(
        "p",
        "bv-species-meta",
        `Población registrada · Colonia ${colonySpecimens.length} · Fauna libre ${wildSpecimens.length}`,
      ));
      if (species.parentSpeciesIds.length > 0) {
        const parents = species.parentSpeciesIds.map((id) => {
          const record = records.find((candidate) => candidate.id === id);
          return record
            ? `${ELEMENT_LABELS[record.element]} ${CONSISTENCY_LABELS[record.consistency]}`
            : "progenitor no observado";
        }).join(" × ");
        entry.append(el("p", "bv-species-meta", `Linaje: ${parents}`));
      }
      this.speciesList.append(entry);
    }
  }

  private openSpecimenJournal(state: GameState, specimen: GameState["slimes"][number]): void {
    this.activeJournalSpecimenId = specimen.id;
    this.activeJournalFilter = "specimen";
    this.journalSearch.value = "";
    for (const [id, button] of this.journalFilterButtons) {
      button.disabled = id === "specimen" && !this.activeJournalSpecimenId;
      button.setAttribute("aria-pressed", String(id === this.activeJournalFilter));
    }
    this.setFieldSection("journal");
    this.renderJournal(state);
    this.journalFilterButtons.get("specimen")?.focus();
  }

  private updateJournal(state: GameState): void {
    const newest = state.journal[state.journal.length - 1];
    const signature = `${state.journal.length}:${newest?.id ?? ""}`;
    if (this.lastJournalEntries === state.journal && signature === this.lastJournalSignature) return;
    this.lastJournalEntries = state.journal;
    this.lastJournalSignature = signature;
    this.renderJournal(state);
  }

  private renderJournal(state: GameState): void {
    const query = this.journalSearch.value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
    const entries = [...state.journal].reverse().filter((entry) => {
      if (!journalMatchesFilter(entry, this.activeJournalFilter)) return false;
      if (this.activeJournalFilter === "specimen" && entry.specimenId !== this.activeJournalSpecimenId) return false;
      const category = journalCategory(entry);
      const searchText = `${entry.text} ${JOURNAL_CATEGORY_LABELS[category]}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("es");
      return searchText.includes(query);
    });
    const activeSpecimen = state.slimes.find((slime) => slime.id === this.activeJournalSpecimenId);
    this.journalSummary.textContent = this.activeJournalFilter === "specimen" && activeSpecimen
      ? `Diario de ${ELEMENT_LABELS[activeSpecimen.element]} ${CONSISTENCY_LABELS[activeSpecimen.consistency]} · ${activeSpecimen.id} · ${entries.length} anotaciones`
      : `${entries.length} de ${state.journal.length} entradas · archivo de campo`;
    this.logList.replaceChildren();

    if (entries.length === 0) {
      this.logList.append(el(
        "p",
        "bv-journal-empty",
        state.journal.length === 0
          ? "Sin anotaciones. Explora, recluta o regresa con una carga para empezar el diario."
          : this.activeJournalFilter === "specimen"
            ? "Aún no hay eventos registrados para este slime. Sus hallazgos, reclutamientos y entregas aparecerán aquí."
          : "No hay entradas con este filtro. Prueba otra búsqueda o categoría.",
      ));
      return;
    }

    for (const entry of entries) {
      const category = journalCategory(entry);
      const card = el("article", "bv-journal-item");
      card.dataset.category = category;
      const heading = el("div", "bv-journal-item-heading");
      heading.append(
        el("span", "bv-journal-category", JOURNAL_CATEGORY_LABELS[category]),
        el("time", "bv-journal-time", formatJournalTime(entry.seconds)),
      );
      const text = el("p", "bv-journal-item-text", entry.text);
      card.append(heading, text);

      if (entry.location || entry.specimenId) {
        const locate = el("button", "bv-journal-locate", "⌖ Localizar en el mapa");
        locate.type = "button";
        locate.addEventListener("click", () => {
          const specimen = entry.specimenId
            ? state.slimes.find((slime) => slime.id === entry.specimenId)
            : undefined;
          const matchingColony = entry.speciesId
            ? state.slimes.find((slime) => slime.speciesId === entry.speciesId && slime.faction === "colony")
            : undefined;
          const selectable = specimen?.faction === "colony" ? specimen : matchingColony;
          if (selectable) this.onSelectSlimes([selectable.id], "replace");
          const point = specimen ?? matchingColony ?? entry.location;
          if (point) this.onMinimapJump({ x: point.x, y: point.y });
        });
        card.append(locate);
      }
      this.logList.append(card);
    }
  }

  private updateRoster(state: GameState): void {
    const colony = state.slimes.filter((slime) => slime.faction === "colony");
    const signature = colony
      .map((slime) => {
        const safe = state.domes.some((dome) => dome.built && Math.hypot(slime.x - dome.x, slime.y - dome.y) <= DOME_SAFE_RADIUS);
        return `${slime.id}:${slime.selected}:${slime.order}:${Math.floor(slime.energy * 10)}:${Math.floor(slime.cargoMinerals)}:${safe}`;
      })
      .join("|");
    if (signature === this.lastRosterSignature) return;
    this.lastRosterSignature = signature;
    const selectedCount = colony.filter((slime) => slime.selected).length;
    const stranded = colony.filter((slime) =>
      slime.order !== "return-home" &&
      slime.energy < SLIME_CRITICAL_ENERGY &&
      !state.domes.some((dome) => dome.built && Math.hypot(slime.x - dome.x, slime.y - dome.y) <= DOME_SAFE_RADIUS),
    );
    const returning = colony.filter((slime) =>
      slime.order === "return-home" &&
      !state.domes.some((dome) => dome.built && Math.hypot(slime.x - dome.x, slime.y - dome.y) <= DOME_SAFE_RADIUS),
    );
    this.rosterSummary.classList.toggle("is-warning", stranded.length > 0);
    this.rosterSummary.textContent = stranded.length > 0
      ? `Rescate pendiente · ${stranded.length} fuera de refugio · ${selectedCount}/${colony.length} seleccionados`
      : `Equipo de campo · ${selectedCount}/${colony.length} seleccionados` +
        (returning.length > 0 ? ` · ${returning.length} regresando` : "");
    this.rosterList.replaceChildren();

    for (const slime of colony) {
      const row = el("div", "bv-roster-entry");
      const item = el("button", "bv-roster-item");
      item.type = "button";
      item.classList.toggle("is-selected", slime.selected);
      item.style.setProperty("--slime-color", `#${ELEMENT_COLORS[slime.element].toString(16).padStart(6, "0")}`);
      item.textContent = `${slime.selected ? "✓" : "○"} ${ELEMENT_LABELS[slime.element]} ${CONSISTENCY_LABELS[slime.consistency]} · #${slime.id} · ` +
        `${Math.round(slime.energy * 100)}% · ${this.describeOrder(state, slime)}`;
      item.title = `${getGenomeTraits(slime.genome).join(" · ")} · Carga ${Math.floor(slime.cargoMinerals)}/${SLIME_CARGO_MINERALS} minerales. ` +
        `Clic para seleccionar; Mayús+clic para añadir o quitar.`;
      item.addEventListener("click", (event) => {
        this.onSelectMode("command");
        this.onSelectSlimes([slime.id], event.shiftKey ? "toggle" : "replace");
      });

      const actions = el("div", "bv-roster-actions");
      const locate = el("button", "bv-roster-action", "⌖");
      locate.type = "button";
      locate.setAttribute("aria-label", `Localizar ${ELEMENT_LABELS[slime.element]} ${CONSISTENCY_LABELS[slime.consistency]} ${slime.id} en el mapa`);
      locate.title = `Localizar ${ELEMENT_LABELS[slime.element]} ${CONSISTENCY_LABELS[slime.consistency]} ${slime.id} en el mapa`;
      locate.addEventListener("click", () => {
        this.onSelectMode("command");
        this.onSelectSlimes([slime.id], "replace");
        this.onMinimapJump({ x: slime.x, y: slime.y });
      });
      const diary = el("button", "bv-roster-action", "▤");
      diary.type = "button";
      diary.setAttribute("aria-label", `Diario de ${ELEMENT_LABELS[slime.element]} ${CONSISTENCY_LABELS[slime.consistency]} ${slime.id}`);
      diary.title = `Ver eventos de ${ELEMENT_LABELS[slime.element]} ${CONSISTENCY_LABELS[slime.consistency]} ${slime.id}`;
      diary.addEventListener("click", () => this.openSpecimenJournal(state, slime));
      actions.append(locate, diary);
      row.append(item, actions);
      this.rosterList.append(row);
    }
  }

  private describeOrder(state: GameState, slime: GameState["slimes"][number]): string {
    let target: string | undefined;
    if (slime.order === "mine-vein") {
      target = state.mineralVeins.find((vein) => vein.id === slime.orderTargetId)?.name;
    } else if (slime.order === "harvest-food") {
      const food = state.foodNodes.find((node) => node.id === slime.orderTargetId);
      target = food ? (food.kind === "nectar" ? "néctar" : "hongos") : undefined;
    } else if (slime.order === "seek-slime") {
      const wild = state.slimes.find((candidate) => candidate.id === slime.orderTargetId);
      target = wild ? `${wild.label} · confianza ${Math.round(wild.tameProgress * 100)}%` : undefined;
    }
    return target ? `${ORDER_LABELS[slime.order]} · ${target}` : ORDER_LABELS[slime.order];
  }

  private ensureGoalItem(id: string, label: string): HTMLButtonElement {
    const existing = this.goalItems.get(id);
    if (existing) return existing;
    const item = el("button", "bv-goal-item");
    item.type = "button";
    item.textContent = `○ ${label}`;
    item.title = "Clic para enfocar la cámara hacia este objetivo";
    item.addEventListener("click", () => this.focusGoal(id));
    this.goalsList.append(item);
    this.goalItems.set(id, item);
    return item;
  }

  private countSafeReserve(state: GameState, selected: GameState["slimes"]): number {
    const selectedIds = new Set(selected.map((slime) => slime.id));
    return state.slimes.filter((slime) =>
      slime.faction === "colony" &&
      !selectedIds.has(slime.id) &&
      state.domes.some((dome) => dome.built && Math.hypot(slime.x - dome.x, slime.y - dome.y) <= DOME_SAFE_RADIUS),
    ).length;
  }

  private drawMinimap(state: GameState, cam: WorldPoint): void {
    const ctx = this.minimapCtx;
    const w = this.minimap.width;
    const h = this.minimap.height;
    ctx.fillStyle = "#101a1f";
    ctx.fillRect(0, 0, w, h);

    const cw = w / FOG_COLS;
    const ch = h / FOG_ROWS;
    const isExplored = (x: number, y: number): boolean =>
      state.explored[worldToFogIndex(x, y).index] === 1;
    ctx.fillStyle = "#2b4238";
    for (let r = 0; r < FOG_ROWS; r += 1) {
      for (let c = 0; c < FOG_COLS; c += 1) {
        if (state.explored[r * FOG_COLS + c] === 1) {
          ctx.fillRect(c * cw, r * ch, cw + 0.5, ch + 0.5);
        }
      }
    }

    const tx = (wx: number) => ((wx + WORLD_X_LIMIT) / (WORLD_X_LIMIT * 2)) * w;
    const ty = (wy: number) => ((wy + WORLD_Y_LIMIT) / (WORLD_Y_LIMIT * 2)) * h;

    for (const biome of BIOME_ZONES) {
      if (!isExplored(biome.x, biome.y)) continue;
      const x = tx(biome.x);
      const y = ty(biome.y);
      const radiusX = (biome.radius / (WORLD_X_LIMIT * 2)) * w;
      const radiusY = (biome.radius / (WORLD_Y_LIMIT * 2)) * h;
      const color = biome.color.toString(16).padStart(6, "0");
      ctx.beginPath();
      ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
      ctx.fillStyle = `#${color}18`;
      ctx.fill();
      ctx.strokeStyle = `#${color}70`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const knownBuiltDomes = state.domes.filter((dome) => dome.built && isExplored(dome.x, dome.y));
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(108, 240, 184, 0.46)";
    for (let i = 1; i < knownBuiltDomes.length; i += 1) {
      const dome = knownBuiltDomes[i];
      const nearest = knownBuiltDomes.slice(0, i).sort((a, b) =>
        Math.hypot(a.x - dome.x, a.y - dome.y) - Math.hypot(b.x - dome.x, b.y - dome.y),
      )[0];
      ctx.beginPath();
      ctx.moveTo(tx(nearest.x), ty(nearest.y));
      ctx.lineTo(tx(dome.x), ty(dome.y));
      ctx.stroke();
    }
    ctx.setLineDash([]);

    for (const dome of knownBuiltDomes) {
      ctx.beginPath();
      ctx.ellipse(
        tx(dome.x),
        ty(dome.y),
        (DOME_SAFE_RADIUS / (WORLD_X_LIMIT * 2)) * w,
        (DOME_SAFE_RADIUS / (WORLD_Y_LIMIT * 2)) * h,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = "rgba(108, 240, 184, 0.06)";
      ctx.fill();
      ctx.strokeStyle = "rgba(108, 240, 184, 0.34)";
      ctx.stroke();
    }

    for (const d of state.domes) {
      if (!isExplored(d.x, d.y)) continue;
      ctx.beginPath();
      ctx.arc(tx(d.x), ty(d.y), d.built ? 4.5 : 3.5, 0, Math.PI * 2);
      if (d.built) {
        ctx.fillStyle = "#6cf0b8";
        ctx.fill();
      } else {
        ctx.strokeStyle = "#f0cf78";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    ctx.fillStyle = "#f5d462";
    for (const v of state.mineralVeins) {
      if (v.depleted || !isExplored(v.x, v.y)) continue;
      ctx.fillRect(tx(v.x) - 2, ty(v.y) - 2, 4, 4);
    }

    for (const s of state.slimes) {
      if (!isExplored(s.x, s.y)) continue;
      ctx.beginPath();
      ctx.arc(tx(s.x), ty(s.y), s.faction === "colony" ? 3 : 2.3, 0, Math.PI * 2);
      ctx.fillStyle = s.faction === "colony" ? "#7effb2" : `#${ELEMENT_COLORS[s.element].toString(16).padStart(6, "0")}`;
      ctx.fill();
    }

    const target = this.activeObjective?.targetPoint;
    if (target && isExplored(target.x, target.y)) {
      const radius = 4 + Math.sin(state.elapsedSeconds * 5) * 1.2;
      ctx.beginPath();
      ctx.arc(tx(target.x), ty(target.y), radius, 0, Math.PI * 2);
      ctx.strokeStyle = "#ffd36a";
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    ctx.strokeRect(tx(cam.x) - 18, ty(cam.y) - 13, 36, 26);
  }

  private readonly handleMinimapClick = (event: PointerEvent): void => {
    const r = this.minimap.getBoundingClientRect();
    const nx = (event.clientX - r.left) / r.width;
    const ny = (event.clientY - r.top) / r.height;
    const wx = -WORLD_X_LIMIT + nx * WORLD_X_LIMIT * 2;
    const wy = -WORLD_Y_LIMIT + ny * WORLD_Y_LIMIT * 2;
    this.onMinimapJump({ x: wx, y: wy });
  };
}
