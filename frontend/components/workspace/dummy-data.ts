// Device sizes used by the canvas and the preview.

// Canvas size of a phone frame. The inner area keeps the 390x844 aspect ratio
// that generated screens are designed at (266 / 390 * 844 + 14px bezel = 590).
export const SCREEN_WIDTH = 280
export const SCREEN_HEIGHT = 590

/** A frame's bezels, top and bottom together: an ordinary phone's, and one with a home button. */
export const NOTCH_BEZEL = 14
export const HOME_BUTTON_BEZEL = 52

/** The preview frame keeps its width and takes the phone's proportions (266 is the screen inside the 7px bezels). */
export const previewFrameHeight = (device: { width: number; height: number }, homeButton = false) =>
  Math.round((266 * device.height) / device.width) + (homeButton ? HOME_BUTTON_BEZEL : NOTCH_BEZEL)

/** How the preview fits that frame into the stage: this much room on every side, and never larger than this scale. */
export const PREVIEW_PAD = 24
export const PREVIEW_MAX_SCALE = 1.2
export const SCREEN_GAP = 80
export const DEVICE_WIDTH = 390
export const DEVICE_HEIGHT = 844
