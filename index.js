import { Config } from './src/config.js'
import { installFallback } from './src/fallback.js'

export const name = 'dsh-fallback-models'
export const inject = ['llm', 'sessionProjections']
export { Config }

export function apply(ctx, config) {
  return installFallback(ctx, config)
}
