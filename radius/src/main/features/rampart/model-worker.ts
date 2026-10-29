import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Gate, createGateModel, verifyPinned, MODEL_FILES, type OrtLike } from '@nationaldesignstudio/rampart-edge'
import { browserSpans } from './model-policy'

type ParentPort = { on(event: 'message', callback: (event: { data: unknown }) => void): void; postMessage(message: unknown): void }
const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
if (!port) throw Error('Rampart must run in its utility process')
let gate: Promise<Gate> | undefined
async function runtime(): Promise<{ ort: OrtLike; provider: string }> {
  // ORT 1.30 ships no darwin/x64 binary. Keep the validated WASM path there.
  // Native CPU inference stays outside the renderer/main process; two threads
  // avoid the default all-core pool competing with page layout and animation.
  if (process.platform === 'darwin' && process.arch === 'x64') {
    const ort = await import('onnxruntime-web')
    ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false
    return { ort, provider: 'wasm' }
  }
  const native = await import('onnxruntime-node')
  return { provider: 'cpu', ort: {
    Tensor: native.Tensor,
    InferenceSession: { create: (bytes, options) => native.InferenceSession.create(bytes, {
      ...options, intraOpNumThreads: 2, interOpNumThreads: 1, executionMode: 'sequential',
    }) },
  } }
}
async function load(directory: string) {
  const [model, vocab] = await Promise.all([
    readFile(join(directory, 'onnx/model_q4.onnx')), readFile(join(directory, 'vocab.txt')),
  ])
  await Promise.all([
    verifyPinned('model', model, MODEL_FILES['onnx/model_q4.onnx']),
    verifyPinned('vocab', vocab, MODEL_FILES['vocab.txt']),
  ])
  const { ort, provider } = await runtime()
  const classifier = new Gate(await createGateModel(ort, model, vocab.toString('utf8'), { executionProviders: [provider] }), undefined, { builtIn: false })
  // Loading a session alone leaves lazy kernel initialization on the first
  // page request. Warm an actual inference using fixed, non-page text.
  await classifier.check('Public information about the project.')
  return classifier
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
      // A transient asset/runtime startup failure must not poison all future
      // retries through a permanently rejected initialization promise.
      gate = undefined
      // Page text, decisions, and exception contents must never reach logs.
      port.postMessage({ id: message.id, ok: false })
    }
  })
})
