export interface SyntheticBorrowerProfile {
  id: string;
  name: string;
  age: number;
  city: string;
  occupation: string;
  kycStatus: "verified" | "expired";
  verificationLevel: string;
  kycTtlSeconds: number;
  monthlyIncome: number;
  consecutiveMonths: number;
  employerName: string;
  platformName: string;
  analysisPeriodMonths: number;
  incomeBandMin: number;
  incomeBandMax: number;
  activeIncomeMonths: number;
  incomeConsistency: number;
  existingMonthlyObligations: number;
  highRiskIndicators: string[];
  averageMonthlyInflows: number;
  notes: string;
}

export const INCOME_THRESHOLD_INR = 25_000;

export const SYNTHETIC_PROFILES: readonly SyntheticBorrowerProfile[] = [
  {
    id: "rahul-das",
    name: "Rahul Das",
    age: 26,
    city: "Bengaluru, Karnataka",
    occupation: "Delivery rider",
    kycStatus: "verified",
    verificationLevel: "Aadhaar + selfie",
    kycTtlSeconds: 365 * 24 * 60 * 60,
    monthlyIncome: 32_000,
    consecutiveMonths: 6,
    employerName: "Demo Gig Platform Pvt Ltd",
    platformName: "Demo Gig Platform",
    analysisPeriodMonths: 6,
    incomeBandMin: 25_000,
    incomeBandMax: 35_000,
    activeIncomeMonths: 6,
    incomeConsistency: 0.92,
    existingMonthlyObligations: 0,
    highRiskIndicators: [],
    averageMonthlyInflows: 32_400,
    notes: "Active gig worker · qualifies above 25,000 INR threshold",
  },
  {
    id: "priya-nair",
    name: "Priya Nair",
    age: 31,
    city: "Kochi, Kerala",
    occupation: "Food delivery partner",
    kycStatus: "verified",
    verificationLevel: "Aadhaar + selfie",
    kycTtlSeconds: 365 * 24 * 60 * 60,
    monthlyIncome: 19_000,
    consecutiveMonths: 4,
    employerName: "SwiftMeal Logistics Pvt Ltd",
    platformName: "SwiftMeal Partner",
    analysisPeriodMonths: 6,
    incomeBandMin: 15_000,
    incomeBandMax: 22_000,
    activeIncomeMonths: 4,
    incomeConsistency: 0.78,
    existingMonthlyObligations: 2_000,
    highRiskIndicators: [],
    averageMonthlyInflows: 19_200,
    notes: "Verified income 19,000 INR · below 25,000 INR threshold",
  },
  {
    id: "imran-sheikh",
    name: "Imran Sheikh",
    age: 29,
    city: "Pune, Maharashtra",
    occupation: "Bike taxi partner",
    kycStatus: "expired",
    verificationLevel: "Aadhaar + selfie",
    kycTtlSeconds: -24 * 60 * 60,
    monthlyIncome: 28_000,
    consecutiveMonths: 8,
    employerName: "MetroRide Mobility Pvt Ltd",
    platformName: "MetroRide Fleet",
    analysisPeriodMonths: 6,
    incomeBandMin: 25_000,
    incomeBandMax: 32_000,
    activeIncomeMonths: 6,
    incomeConsistency: 0.85,
    existingMonthlyObligations: 4_500,
    highRiskIndicators: [],
    averageMonthlyInflows: 28_100,
    notes: "KYC verification expired",
  },
  {
    id: "kavita-rao",
    name: "Kavita Rao",
    age: 34,
    city: "Hyderabad, Telangana",
    occupation: "Independent courier",
    kycStatus: "verified",
    verificationLevel: "Aadhaar + video KYC",
    kycTtlSeconds: 365 * 24 * 60 * 60,
    monthlyIncome: 36_000,
    consecutiveMonths: 10,
    employerName: "Deccan Express Logistics Pvt Ltd",
    platformName: "Deccan Courier",
    analysisPeriodMonths: 6,
    incomeBandMin: 30_000,
    incomeBandMax: 40_000,
    activeIncomeMonths: 5,
    incomeConsistency: 0.64,
    existingMonthlyObligations: 8_000,
    highRiskIndicators: ["frequent_overdrafts", "high_bounce_ratio"],
    averageMonthlyInflows: 35_800,
    notes: "High-risk cash-flow indicators flagged",
  },
  {
    id: "suresh-patil",
    name: "Suresh Patil",
    age: 41,
    city: "Nashik, Maharashtra",
    occupation: "Parcel delivery partner",
    kycStatus: "verified",
    verificationLevel: "Aadhaar + video KYC",
    kycTtlSeconds: 365 * 24 * 60 * 60,
    monthlyIncome: 41_000,
    consecutiveMonths: 28,
    employerName: "Sahyadri Parcel Services Pvt Ltd",
    platformName: "Sahyadri Parcel",
    analysisPeriodMonths: 6,
    incomeBandMin: 38_000,
    incomeBandMax: 45_000,
    activeIncomeMonths: 6,
    incomeConsistency: 0.96,
    existingMonthlyObligations: 0,
    highRiskIndicators: [],
    averageMonthlyInflows: 41_300,
    notes: "Clean history · 28 consecutive months",
  },
];

const PROFILE_MAP = new Map(SYNTHETIC_PROFILES.map((profile) => [profile.id, profile]));

export function getSyntheticProfile(profileId: string): SyntheticBorrowerProfile | undefined {
  return PROFILE_MAP.get(profileId);
}

export function listSyntheticProfiles() {
  return SYNTHETIC_PROFILES.map((profile) => ({
    id: profile.id,
    name: profile.name,
    age: profile.age,
    city: profile.city,
    occupation: profile.occupation,
    kycStatus: profile.kycStatus,
    monthlyIncome: profile.monthlyIncome,
    notes: profile.notes,
  }));
}
