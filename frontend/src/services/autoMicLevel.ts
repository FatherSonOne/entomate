import workletUrl from './autoMicLevel.worklet.js?url&no-inline'

export function supportsAutoMicLevel(): boolean {
  return typeof AudioWorkletNode === 'function'
}

export async function createAutoMicLevel(context: BaseAudioContext): Promise<AudioWorkletNode> {
  if (!supportsAutoMicLevel() || !context.audioWorklet) {
    throw new Error('Auto mic level is unavailable in this browser.')
  }
  await context.audioWorklet.addModule(workletUrl)
  return new AudioWorkletNode(context, 'entomate-auto-mic-level')
}
