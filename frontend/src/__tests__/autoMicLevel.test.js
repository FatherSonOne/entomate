import { describe, expect, test } from 'vitest'
import { AutoMicLevel } from '../services/autoMicLevel.worklet'

const sampleRate = 48_000
const blockSize = 128

function rms(channel) {
  return Math.sqrt(channel.reduce((sum, sample) => sum + sample ** 2, 0) / channel.length)
}

function quietSpeech() {
  return Float32Array.from({ length: blockSize }, (_, i) =>
    0.019 * Math.sin(i / 10) + 0.008 * Math.sin(i / 5) + 0.006 * Math.sin(i / 2))
}

describe('auto mic level', () => {
  test('raises a consistently quiet voice gradually and holds the gain below four times the input', () => {
    const leveller = new AutoMicLevel(sampleRate)
    const input = quietSpeech()
    const output = new Float32Array(blockSize)

    leveller.process([input], [output])
    expect(rms(output) / rms(input)).toBeLessThan(1.02)
    for (let i = 0; i < 450; i++) leveller.process([input], [output])
    expect(rms(output) / rms(input)).toBeGreaterThan(3)
    expect(rms(output) / rms(input)).toBeLessThan(4)
  })

  test('limits sudden peaks immediately on both channels and returns to the quiet speech level', () => {
    const leveller = new AutoMicLevel(sampleRate)
    const quiet = quietSpeech()
    const left = new Float32Array(blockSize)
    const right = new Float32Array(blockSize)
    for (let i = 0; i < 450; i++) leveller.process([quiet, quiet], [left, right])
    const before = rms(left)
    const spikeLeft = quiet.slice()
    const spikeRight = quiet.slice()
    spikeLeft[0] = 0.99
    spikeRight[0] = -0.5
    spikeRight[blockSize - 1] = -0.99
    leveller.process([spikeLeft, spikeRight], [left, right])
    expect(left[0]).toBeCloseTo(0.8, 3)
    expect(right[0] / left[0]).toBeCloseTo(-0.5 / 0.99, 5)
    expect(Math.max(...left.map(Math.abs), ...right.map(Math.abs))).toBeLessThanOrEqual(0.800001)
    for (let i = 0; i < 450; i++) leveller.process([quiet, quiet], [left, right])
    expect(rms(left)).toBeGreaterThan(before * 0.9)
  })

  test('preserves quiet background below the detection floor and resets after losing input', () => {
    const leveller = new AutoMicLevel(sampleRate)
    const noise = new Float32Array(blockSize).fill(0.002)
    const output = new Float32Array(blockSize)
    for (let i = 0; i < 450; i++) leveller.process([noise], [output])
    expect(output).toEqual(noise)
    const speech = quietSpeech()
    for (let i = 0; i < 450; i++) leveller.process([speech], [output])
    leveller.process([], [output])
    leveller.process([noise], [output])
    expect(output).toEqual(noise)
  })
})
