// More → "How AquaSense works": the first-launch intro again, with Close / Done instead of Skip.
import { router } from 'expo-router';

import { IntroPager } from '@/components/IntroPager';

export default function HowItWorksScreen() {
  return (
    <IntroPager
      mode="replay"
      onDone={() => (router.canGoBack() ? router.back() : router.replace('/'))}
    />
  );
}
