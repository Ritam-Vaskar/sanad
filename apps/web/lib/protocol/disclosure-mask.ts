export const disclosureBitPositions = {
  kycStatus: 0,
  ageOver21: 1,
  incomeThreshold: 2,
  incomeBand: 3,
  cashflowStability: 4,
  employerName: 5,
  rawStatements: 6,
  exactIncome: 7,
} as const

export type DisclosureCategory = keyof typeof disclosureBitPositions
export type DisclosureFlags = Record<DisclosureCategory, boolean>

export const protectedDisclosureCategories: ReadonlySet<DisclosureCategory> = new Set([
  'employerName',
  'rawStatements',
  'exactIncome',
])

export function disclosureMaskFromFlags(flags: Partial<DisclosureFlags>): number {
  let mask = 0
  for (const [category, bit] of Object.entries(disclosureBitPositions) as [DisclosureCategory, number][]) {
    if (!flags[category]) continue
    if (protectedDisclosureCategories.has(category)) {
      throw new Error(`Protected disclosure category "${category}" cannot be enabled.`)
    }
    mask |= 1 << bit
  }
  return mask
}

export function disclosureFlagsFromMask(mask: number): DisclosureFlags {
  if (!Number.isInteger(mask) || mask < 0 || mask > 0xff) {
    throw new Error('disclosureMask must be an unsigned 8-bit integer.')
  }
  return {
    kycStatus: (mask & (1 << disclosureBitPositions.kycStatus)) !== 0,
    ageOver21: (mask & (1 << disclosureBitPositions.ageOver21)) !== 0,
    incomeThreshold: (mask & (1 << disclosureBitPositions.incomeThreshold)) !== 0,
    incomeBand: (mask & (1 << disclosureBitPositions.incomeBand)) !== 0,
    cashflowStability: (mask & (1 << disclosureBitPositions.cashflowStability)) !== 0,
    employerName: (mask & (1 << disclosureBitPositions.employerName)) !== 0,
    rawStatements: (mask & (1 << disclosureBitPositions.rawStatements)) !== 0,
    exactIncome: (mask & (1 << disclosureBitPositions.exactIncome)) !== 0,
  }
}
