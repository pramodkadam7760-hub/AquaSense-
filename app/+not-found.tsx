// Any address without a screen (including "/" while logged out, since Home is behind the
// auth guard) is sent to the right place instead of showing "Unmatched route".
import { Redirect } from 'expo-router';

import { useAuth } from '@/hooks/useAuth';

export default function NotFound() {
  const { user } = useAuth();
  return <Redirect href={user ? '/' : '/login'} />;
}
