import { describe, it, expect } from "vitest";
import {
  buildWorkBlockLinkOptions,
  workBlockCurrentLinkKey,
  workBlockLinkKey,
  workBlockLinkLabel,
} from "@/lib/work-block-links";

const project = {
  phaseSteps: [
    { id: "s1A", phase: "phase_1" as const, stepCode: "1A", stepName: "Welcome call" },
    { id: "s2D2", phase: "phase_2" as const, stepCode: "2D2", stepName: "Final tight measurement at site" },
    { id: "s2A", phase: "phase_2" as const, stepCode: "2A", stepName: "Purchase requirement" },
    { id: "s3C1", phase: "phase_3" as const, stepCode: "3C1", stepName: "Aluminum framework" },
  ],
  procurementItems: [
    { id: "pHw", itemType: "hardware" as const },
    { id: "pSec", itemType: "section" as const },
  ],
  glassPurchaseOrder: { id: "g1" },
};

describe("buildWorkBlockLinkOptions", () => {
  const options = buildWorkBlockLinkOptions(project);

  it("never offers a Phase 1 step", () => {
    expect(options.some((o) => o.link.id === "s1A")).toBe(false);
  });

  it("groups Phase 2/3 steps (in step order), then each tracker's rows, then the glass PO", () => {
    expect([...new Set(options.map((o) => o.group))]).toEqual([
      "Phase 2 steps",
      "Phase 3 steps",
      "Section procurement",
      "Hardware procurement",
      "Glass PO",
    ]);
    expect(options.filter((o) => o.group === "Phase 2 steps").map((o) => o.label)).toEqual([
      "2A · Purchase requirement",
      "2D2 · Final tight measurement at site",
    ]);
  });

  it("offers every tracker row as a sub-task, e.g. Section · Arrived for powder coating", () => {
    const powderCoating = options.find((o) => o.label === "Section · Arrived for powder coating");
    expect(powderCoating?.link).toEqual({ kind: "procurement_item", id: "pSec", stageLabel: "Arrived for powder coating" });
    expect(options.filter((o) => o.group === "Section procurement")).toHaveLength(9);
    expect(options.filter((o) => o.group === "Hardware procurement")).toHaveLength(6);
    expect(options.filter((o) => o.group === "Glass PO").map((o) => o.label)).toContain("Glass PO · QC checked");
  });

  it("leaves the glass PO out until it exists", () => {
    expect(buildWorkBlockLinkOptions({ ...project, glassPurchaseOrder: null }).some((o) => o.group === "Glass PO")).toBe(false);
  });

  it("gives every option a unique key", () => {
    expect(new Set(options.map((o) => o.key)).size).toBe(options.length);
  });
});

describe("workBlockLinkLabel / workBlockCurrentLinkKey", () => {
  const unlinked = { linkedStageLabel: null, linkedPhaseStep: null, linkedProcurementItem: null, linkedGlassPurchaseOrder: null };

  it("words each kind of link the way the dropdown does", () => {
    expect(workBlockLinkLabel(unlinked)).toBeNull();
    expect(workBlockLinkLabel({ ...unlinked, linkedPhaseStep: { stepCode: "2D2", stepName: "Final tight measurement at site" } })).toBe(
      "2D2 · Final tight measurement at site"
    );
    expect(
      workBlockLinkLabel({ ...unlinked, linkedProcurementItem: { itemType: "section" }, linkedStageLabel: "Arrived for powder coating" })
    ).toBe("Section · Arrived for powder coating");
    expect(workBlockLinkLabel({ ...unlinked, linkedGlassPurchaseOrder: { id: "g1" }, linkedStageLabel: "QC checked" })).toBe(
      "Glass PO · QC checked"
    );
  });

  it("maps a stored link back to its dropdown option, so editing preselects it", () => {
    const options = buildWorkBlockLinkOptions(project);
    const stored = { linkedPhaseStepId: null, linkedProcurementItemId: "pSec", linkedGlassPurchaseOrderId: null, linkedStageLabel: "Arrived for powder coating" };
    const key = workBlockCurrentLinkKey(stored);
    expect(options.find((o) => o.key === key)?.label).toBe("Section · Arrived for powder coating");
    expect(workBlockCurrentLinkKey({ ...stored, linkedProcurementItemId: null, linkedStageLabel: null })).toBeNull();
    expect(workBlockLinkKey({ kind: "phase_step", id: "s2A" })).toBe(options.find((o) => o.link.id === "s2A")?.key);
  });
});
