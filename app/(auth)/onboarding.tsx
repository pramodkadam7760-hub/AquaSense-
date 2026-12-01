// First-launch intro: "How AquaSense works" (spec 8C). Shown once before the first login
// (login redirects here until it has been seen); it can be replayed from More.
import { router } from 'expo-router';

import { IntroPager } from '@/components/IntroPager';
import { useAppStore } from '@/store/appStore';

export default function OnboardingScreen() {
  const setSeen = useAppStore((s) => s.setOnboardingSeen);
  return (
    <IntroPager
      mode="first"
      onDone={() => {
        setSeen();
        router.replace('/login');
      }}
    />
  );
}
