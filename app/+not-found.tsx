import { Redirect } from 'expo-router';
import React from 'react';

export default function NotFoundRedirect() {
  return <Redirect href="/(tabs)" />;
}
