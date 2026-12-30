// A briefing must be able to include every retained candidate in the issue.
export const pressRowLimit = 200;
// 200 Korean summaries of up to 800 characters, the overview and JSON framing.
export const pressRequestBytes = 1024 * 1024;
// Cropped projects use a separate command so ordinary edits retain their original limit.
export const plateBytes = 3_200_000;
export const plateRequestBytes = plateBytes + 4096;
