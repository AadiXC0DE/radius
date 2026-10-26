import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Gate, createGateModel, verifyPinned, MODEL_FILES } from '@nationaldesignstudio/rampart-edge'
import * as ort from 'onnxruntime-web'
import { browserSpans } from './model-policy'

type ParentPort = { on(event: 'message', callback: (event: { data: unknown }) => void): void; postMessage(message: unknown): void }
const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
if (!port) throw Error('Rampart must run in its utility process')
ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false
let gate: Promise<Gate> | undefined
async function load(directory: string) {
  const [model, vocab] = await Promise.all([
    readFile(join(directory, 'onnx/model_q4.onnx')), readFile(join(directory, 'vocab.txt')),
  ])
  await Promise.all([
    verifyPinned('model', model, MODEL_FILES['onnx/model_q4.onnx']),
    verifyPinned('vocab', vocab, MODEL_FILES['vocab.txt']),
  ])
  return new Gate(await createGateModel(ort, model, vocab.toString('utf8'), { executionProviders: ['wasm'] }), undefined, { builtIn: false })
}
let chain = Promise.resolve()
port.on('message', event => {
  const message = event.data as { id: number; directory: string; texts: string[] }
  chain = chain.then(async () => {
    try {
      if (!Array.isArray(message.texts) || message.texts.length > 150 ||
          message.texts.some(text => typeof text !== 'string' || text.length > 8000) ||
          message.texts.reduce((sum, text) => sum + text.length, 0) > 32000) throw Error('Input exceeds preview limits')
      gate ??= load(message.directory)
      const classifier = await gate
      const results: { spans: ReturnType<typeof browserSpans> }[] = []
      for (const text of message.texts) results.push({ spans: browserSpans(text, await classifier.check(text)) })
      port.postMessage({ id: message.id, ok: true, results })
    } catch {
      // Page text, decisions, and exception contents must never reach logs.
      port.postMessage({ id: message.id, ok: false })
    }
  })
})
