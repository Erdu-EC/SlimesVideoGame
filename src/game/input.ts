import type { CommandMode, GameInput, WorldPoint } from "./model";

export class InputController {
  private modeSelected: CommandMode | null = null;
  private selectionMode: "replace" | "add" | "toggle" | null = null;
  private selectIds: string[] | null = null;
  private selectAt: WorldPoint | null = null;
  private rightClickAt: WorldPoint | null = null;
  private leftActionAt: WorldPoint | null = null;
  private breedSelected = false;
  private triggerFuse = false;
  private retreatAll = false;

  constructor() {
    window.addEventListener("keydown", this.handleKeyDown);
  }

  read(): GameInput {
    return {
      modeSelected: this.modeSelected,
      selectionMode: this.selectionMode,
      selectIds: this.selectIds,
      selectAt: this.selectAt,
      rightClickAt: this.rightClickAt,
      leftActionAt: this.leftActionAt,
      breedSelected: this.breedSelected,
      triggerFuse: this.triggerFuse,
      retreatAll: this.retreatAll,
    };
  }

  setMode(mode: CommandMode): void {
    this.modeSelected = mode;
  }

  queueSelectAt(point: WorldPoint, selectionMode: "replace" | "add" | "toggle" = "replace"): void {
    this.selectAt = { ...point };
    this.selectionMode = selectionMode;
  }

  queueSelectIds(ids: string[], selectionMode: "replace" | "add" | "toggle" = "replace"): void {
    this.selectIds = [...ids];
    this.selectionMode = selectionMode;
  }

  queueRightClick(point: WorldPoint): void {
    this.rightClickAt = { ...point };
  }

  queueLeftAction(point: WorldPoint): void {
    this.leftActionAt = { ...point };
  }

  queueFeedAt(point: WorldPoint): void {
    this.modeSelected = "feed";
    this.leftActionAt = { ...point };
  }

  queueBuildAt(point: WorldPoint): void {
    this.modeSelected = "build-dome";
    this.leftActionAt = { ...point };
  }

  queueBreed(): void {
    this.breedSelected = true;
  }

  queueFuse(): void {
    this.triggerFuse = true;
  }

  queueRetreatAll(): void {
    this.retreatAll = true;
  }

  consumeTransientEvents = (): void => {
    this.modeSelected = null;
    this.selectionMode = null;
    this.selectIds = null;
    this.selectAt = null;
    this.rightClickAt = null;
    this.leftActionAt = null;
    this.breedSelected = false;
    this.triggerFuse = false;
    this.retreatAll = false;
  };

  dispose(): void {
    window.removeEventListener("keydown", this.handleKeyDown);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;
    switch (event.key) {
      case "1": this.modeSelected = "command"; break;
      case "2": this.modeSelected = "feed"; break;
      case "3": this.modeSelected = "build-dome"; break;
      case "4": this.breedSelected = true; break;
      case "5": this.retreatAll = true; break;
      case "6": this.triggerFuse = true; break;
    }
  };
}
