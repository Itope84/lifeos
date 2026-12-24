import type { ComponentType } from 'react';

/**
 * Built-in blocks kept from agents' custom ones. A page or reply uses one with a fence named after it:
 *
 *     ```<name>
 *     { JSON data }
 *     ```
 *
 * To add one: a component here taking { data }, using the theme tokens, and its name in the agents' system prompt
 * (apps/server/src/agents.ts, the "Blocks" line).
 */
export const BLOCKS: Record<string, ComponentType<{ data: unknown }>> = {};
