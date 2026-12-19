import { describe, expect, test } from 'vitest'
import { parseLoudnorm } from './loudness'

// Real ffmpeg 7 stderr tails (loudnorm print_format=json), on an H3 clip and on silence.
const PASS1 = `      handler_name    : SoundHandler
[Parsed_loudnorm_0 @ 000001d20053df40]
{
	"input_i" : "-23.38",
	"input_tp" : "-4.44",
	"input_lra" : "2.90",
	"input_thresh" : "-33.49",
	"output_i" : "-13.97",
	"output_tp" : "-1.50",
	"output_lra" : "1.80",
	"output_thresh" : "-23.97",
	"normalization_type" : "dynamic",
	"target_offset" : "-0.03"
}
[out#0/null @ 000001d27fd9b1c0] video:51KiB audio:3888KiB subtitle:0KiB other streams:0KiB global headers:0KiB muxing overhead: unknown
frame=  124 fps=0.0 q=-0.0 Lsize=N/A time=00:00:05.16 bitrate=N/A speed=46.4x elapsed=0:00:00.11`
const SILENT = `{
	"input_i" : "-inf",
	"input_tp" : "-inf",
	"input_lra" : "0.00",
	"input_thresh" : "-70.00",
	"output_i" : "-inf",
	"output_tp" : "-inf",
	"output_lra" : "0.00",
	"output_thresh" : "-70.00",
	"normalization_type" : "dynamic",
	"target_offset" : "inf"
}`

describe('parseLoudnorm', () => {
  test("reads ffmpeg's loudnorm JSON", () => {
    expect(parseLoudnorm(PASS1)).toEqual({
      input_i: -23.38, input_tp: -4.44, input_lra: 2.9, input_thresh: -33.49, target_offset: -0.03,
      output_i: -13.97, normalization_type: 'dynamic',
    })
  })

  test('a silent mix measures -inf: no stats', () => {
    expect(parseLoudnorm(SILENT)).toBeNull()
    expect(parseLoudnorm('no json here')).toBeNull()
  })

  test('reads linear and dynamic from the second pass, the last block winning', () => {
    const linear = PASS1.replace('"dynamic"', '"linear"')
    expect(parseLoudnorm(linear)?.normalization_type).toBe('linear')
    expect(parseLoudnorm(`${PASS1}\n${linear}`)?.normalization_type).toBe('linear')
  })
})
