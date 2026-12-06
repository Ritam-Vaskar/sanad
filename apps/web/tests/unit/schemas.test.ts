import { describe, expect, it } from 'vitest'
import kycSchema from '../../../../shared/schemas/KycCredential.schema.json'
import gigIncomeSchema from '../../../../shared/schemas/GigIncomeCredential.schema.json'
import cashFlowSchema from '../../../../shared/schemas/CashFlowCredential.schema.json'
import presentationRequestSchema from '../../../../shared/schemas/PresentationRequest.schema.json'
import mandateSchema from '../../../../shared/schemas/Mandate.schema.json'
import offerSchema from '../../../../shared/schemas/Offer.schema.json'

describe('shared JSON schemas', () => {
  it('defines the required KYC credential claims', () => {
    expect(kycSchema.$id).toBe('KycCredential')
    expect(Object.keys(kycSchema.properties)).toEqual([
      'kycStatus',
      'ageOver21',
      'verificationLevel',
    ])
  })

  it('defines GigIncomeCredential claims and selective-disclosure defaults', () => {
    expect(gigIncomeSchema.$id).toBe('GigIncomeCredential')
    expect(Object.keys(gigIncomeSchema.properties)).toEqual([
      'incomeThreshold',
      'currency',
      'qualifies',
      'consecutiveMonths',
      'employerName',
      'platformName',
    ])
    expect(gigIncomeSchema.properties.employerName['x-disclosable']).toBe(true)
    expect(gigIncomeSchema.properties.employerName['x-sharedByDefault']).toBe(false)
    expect(gigIncomeSchema.properties.employerName['x-neverSharedByDefault']).toBe(true)
    expect(gigIncomeSchema.properties.platformName['x-disclosable']).toBe(true)
  })

  it('defines CashFlowCredential claims and hidden-by-default averageMonthlyInflows', () => {
    expect(cashFlowSchema.$id).toBe('CashFlowCredential')
    expect(Object.keys(cashFlowSchema.properties)).toEqual([
      'analysisPeriodMonths',
      'incomeBandMin',
      'incomeBandMax',
      'activeIncomeMonths',
      'incomeConsistency',
      'existingMonthlyObligations',
      'highRiskIndicators',
      'averageMonthlyInflows',
    ])
    expect(cashFlowSchema.properties.averageMonthlyInflows['x-disclosable']).toBe(true)
    expect(cashFlowSchema.properties.averageMonthlyInflows['x-sharedByDefault']).toBe(false)
    expect(cashFlowSchema.properties.averageMonthlyInflows['x-hiddenByDefault']).toBe(true)
  })

  it('defines PresentationRequest, Mandate, and Offer schemas', () => {
    expect(presentationRequestSchema.$id).toBe('PresentationRequest')
    expect(mandateSchema.$id).toBe('Mandate')
    expect(offerSchema.$id).toBe('Offer')
  })
})
