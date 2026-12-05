'use client'

import { useQuery } from '@tanstack/react-query'
import { getActivity, getProfile, getCredentials, getIssuers, getLenders, getMandates } from '@/lib/api'
import { useDemoStore } from '@/lib/store/demo-store'
import { BorrowerError, BorrowerSkeleton, BorrowerEmpty } from './borrower-ui'
import { OnboardingFlow, BorrowerPassport } from './onboarding-passport'
import { CredentialDetails, AddProofScreen } from './proof-and-details'
import { AssistantScreen } from './assistant'
import { MandateDetail, RunScreen, OffersScreen } from './mandate-run-offers'
import { ActivityScreen, ProfileScreen } from './activity-profile'
import { t } from './copy'
import { Button } from '@/components/ui/button'
import Link from 'next/link'

export function BorrowerApp({ path }: { path: string }) {
  const personaId = useDemoStore((state) => state.personaId)
  const walletCreated = useDemoStore((state) => state.walletCreated)
  const walletUnlocked = useDemoStore((state) => state.walletUnlocked)
  const language = useDemoStore((state) => state.language)
  const showTechnical = useDemoStore((state) => state.showTechnical)
  const query = useQuery({
    queryKey: ['borrower-app', personaId],
    queryFn: async () => {
      const [borrower, credentials, issuers, lenders, mandates, activity] = await Promise.all([
        getProfile(personaId), getCredentials(personaId), getIssuers(), getLenders(), getMandates(personaId), getActivity(personaId),
      ])
      if (!borrower) throw new Error('This Sanad ID could not be found.')
      return { borrower, credentials, issuers, lenders, mandates, activity }
    },
  })

  if (query.isLoading) return <BorrowerSkeleton rows={4} />
  if (query.isError) return <BorrowerError retry={() => { void query.refetch() }} message={query.error instanceof Error ? query.error.message : undefined} />
  if (path === '/borrower/onboarding') return <OnboardingFlow borrower={query.data?.borrower ?? null} />
  if (!walletCreated || !walletUnlocked) return <OnboardingFlow borrower={query.data?.borrower ?? null} />
  if (!query.data?.borrower) return <BorrowerEmpty title="Sanad ID not found" description="Choose a borrower persona in the demo panel and try again." action={<Button nativeButton={false} role="link" render={<Link href="/borrower/profile" />} size="sm">{t(language, 'Profile')}</Button>} />

  const { borrower } = query.data
  const credentials = query.data.credentials
  const mandates = query.data.mandates
  const shared = { borrower, credentials, issuers: query.data.issuers, language, showTechnical }
  if (path === '/borrower' || path === '/borrower/') return <BorrowerPassport {...shared} mandates={mandates} />
  if (path === '/borrower/add-credential') return <AddProofScreen borrower={borrower} issuers={query.data.issuers} credentials={credentials} language={language} />
  if (path === '/borrower/assistant') return <AssistantScreen borrower={borrower} lenders={query.data.lenders} language={language} />
  if (path.startsWith('/borrower/credentials/')) return <CredentialDetails {...shared} lenders={query.data.lenders} activity={query.data.activity} credentialId={path.slice('/borrower/credentials/'.length)} />
  if (path.startsWith('/borrower/mandates/')) return <MandateDetail mandateId={path.slice('/borrower/mandates/'.length)} borrower={borrower} lenders={query.data.lenders} mandates={mandates} activity={query.data.activity} language={language} />
  if (path.startsWith('/borrower/runs/')) return <RunScreen runId={path.slice('/borrower/runs/'.length)} lenders={query.data.lenders} mandates={mandates} language={language} />
  if (path.startsWith('/borrower/offers/')) return <OffersScreen runId={path.slice('/borrower/offers/'.length)} borrowerId={personaId} lenders={query.data.lenders} language={language} />
  if (path === '/borrower/activity') return <ActivityScreen borrowerId={personaId} credentials={credentials} mandates={mandates} activity={query.data.activity} lenders={query.data.lenders} language={language} showTechnical={showTechnical} />
  if (path === '/borrower/profile') return <ProfileScreen borrower={borrower} language={language} showTechnical={showTechnical} />
  return <BorrowerPassport {...shared} mandates={mandates} />
}
