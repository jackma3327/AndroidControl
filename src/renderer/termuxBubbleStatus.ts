import type { AppPackage } from "../shared/types.js";

import { TERMUX_API_PACKAGE, TERMUX_GUI_PACKAGE } from "./termuxInstallers.js";

export interface TermuxBubbleCompanion {
  label: string;
  packageName: string;
}

export interface TermuxBubbleCompanionStatus extends TermuxBubbleCompanion {
  installed: boolean;
}

export const TERMUX_BUBBLE_COMPANIONS: readonly TermuxBubbleCompanion[] = [
  { label: "Termux:GUI", packageName: TERMUX_GUI_PACKAGE },
  { label: "Termux:API", packageName: TERMUX_API_PACKAGE },
];

export function getTermuxBubbleCompanionStatus(
  apps: Pick<AppPackage, "packageName">[],
): TermuxBubbleCompanionStatus[] {
  const installed = new Set(apps.map((app) => app.packageName));
  return TERMUX_BUBBLE_COMPANIONS.map((app) => ({
    ...app,
    installed: installed.has(app.packageName),
  }));
}
