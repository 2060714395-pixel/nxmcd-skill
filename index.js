import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'nxmcd-skill'
export const inject = ['skills']

const pluginDir = dirname(fileURLToPath(import.meta.url))
const skillDir = join(pluginDir, 'skills', 'nxmcd')
const skillFile = join(skillDir, 'SKILL.md')

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!match) throw new Error(`NXMCD: ${skillFile} 缺少 YAML frontmatter`)
  const front = match[1]
  const content = match[2].trim()
  const field = (key) => {
    const line = front.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))
    return line ? line[1].trim().replace(/^(['"])([\s\S]*)\1$/, '$2') : undefined
  }
  return {
    description: field('description') ?? '',
    whenToUse: field('whenToUse'),
    content,
  }
}

export function apply(ctx) {
  const raw = readFileSync(skillFile, 'utf8')
  const { description, whenToUse, content } = parseFrontmatter(raw)
  if (!description) throw new Error('NXMCD: SKILL.md frontmatter 缺少 description')

  // Keep the registration inside the plugin's own effect; it is removed when
  // the plugin is disabled or the profile is recomposed.
  ctx.effect(() =>
    ctx.skills.register({
      name: 'nxmcd',
      description,
      ...(whenToUse ? { whenToUse } : {}),
      content,
      source: 'runtime',
      provider: 'nxmcd',
      invocation: { modelInvocable: true, userInvocable: true },
      resourceBase: { kind: 'directory', path: skillDir.replaceAll('\\', '/') },
    }),
  )
}
