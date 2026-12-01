import { Stack } from 'expo-router';

// After logout the auth stack always starts at the login screen.
export const unstable_settings = { initialRouteName: 'login' };

export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
