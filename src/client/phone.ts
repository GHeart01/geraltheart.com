/**
 * Phone behaviour. The approved design gives the phone none of its own: the Decode button, the
 * pause control and the meeting form are shared and start in boot.ts, and nothing follows a touch
 * (there is no lens on a phone). So this file is empty and boot.ts does not import it, which saves
 * a phone the request.
 *
 * If the phone gains behaviour of its own, it goes here, and boot.ts imports this file below
 * 641px the way it imports desktop.ts above it.
 */
export function init(): void {}
