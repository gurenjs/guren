/**
 * One JSON file out of a workflow run's artifact, read through the person's `gh` without extracting the archive: the
 * artifact is listed with its size, refused past the limit, downloaded as its zip, and only the named entry is
 * inflated, capped at the limit. An artifact a fork's run uploaded is anyone's to write, so nothing larger, no other
 * entry and no path on disk comes of it.
 */
import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'

import type { GhRepository, GhRunner } from './github-cli'

/** Writes the response of `gh api <path>` to `file`; resolves whether `gh` exited 0. */
export type GhDownload = (path: string, repository: GhRepository, file: string, cwd: string) => Promise<boolean>

export const defaultGhDownload: GhDownload = (path, repository, file, cwd) => new Promise((done) => {
  const out = openSync(file, 'w', 0o600)
  try {
    const child = spawn('gh', ['api', '--hostname', repository.host, path], { cwd, stdio: ['ignore', out, 'ignore'] })
    const timer = setTimeout(() => child.kill('SIGTERM'), 60_000)
    child.once('error', () => { clearTimeout(timer); done(false) })
    child.once('exit', (code) => { clearTimeout(timer); done(code === 0) })
  } finally {
    closeSync(out)
  }
})

/** The named entry of a zip archive, inflated up to `limit` bytes; `undefined` when absent, past it, or not a zip it reads. */
export function zipEntry(archive: Buffer, name: string, limit: number): Buffer | undefined {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0 || end + 22 > archive.length) return undefined
  const entries = archive.readUInt16LE(end + 10)
  let offset = archive.readUInt32LE(end + 16)
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > archive.length || archive.readUInt32LE(offset) !== 0x02014b50) return undefined
    const method = archive.readUInt16LE(offset + 10)
    const compressed = archive.readUInt32LE(offset + 20)
    const size = archive.readUInt32LE(offset + 24)
    const nameLength = archive.readUInt16LE(offset + 28)
    const extra = archive.readUInt16LE(offset + 30)
    const comment = archive.readUInt16LE(offset + 32)
    const local = archive.readUInt32LE(offset + 42)
    const entry = archive.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    offset += 46 + nameLength + extra + comment
    if (entry !== name) continue
    if (size > limit || local + 30 > archive.length || archive.readUInt32LE(local) !== 0x04034b50) return undefined
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28)
    const data = archive.subarray(start, start + compressed)
    try {
      if (method === 0) return data.length <= limit ? Buffer.from(data) : undefined
      return method === 8 ? inflateRawSync(data, { maxOutputLength: limit }) : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

export interface ArtifactRead {
  gh: GhRunner
  repository: GhRepository
  runId: number
  artifact: string
  file: string
  cwd: string
  limit: number
  download?: GhDownload
}

/** The JSON of `file` in the run's artifact named `artifact`, or `undefined` when there is none it reads. */
export async function readArtifactJson({ gh, repository, runId, artifact, file, cwd, limit, download = defaultGhDownload }: ArtifactRead): Promise<unknown | undefined> {
  const listed = await gh(['api', '--hostname', repository.host, `${repository.apiPath}/actions/runs/${runId}/artifacts?per_page=100`, '--jq', `.artifacts[] | select(.name == ${JSON.stringify(artifact)} and .expired == false) | [.id, .size_in_bytes] | @tsv`], cwd)
  const [id, size] = listed.ok ? listed.stdout.trim().split('\n')[0]!.split('\t').map(Number) : []
  if (!id || !Number.isInteger(id) || size === undefined || !Number.isFinite(size) || size > limit) return undefined
  const dir = await mkdtemp(join(tmpdir(), 'guren-artifact-'))
  try {
    const zip = join(dir, 'artifact.zip')
    if (!(await download(`${repository.apiPath}/actions/artifacts/${id}/zip`, repository, zip, cwd))) return undefined
    const archive = await readFile(zip)
    if (archive.length > limit) return undefined
    const entry = zipEntry(archive, file, limit)
    if (!entry) return undefined
    try {
      return JSON.parse(entry.toString('utf8'))
    } catch {
      return undefined
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
