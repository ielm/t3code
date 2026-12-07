import { useAuth, useUser } from "@clerk/expo";
import {
  AuthView,
  type UserProfileCustomPage,
  UserProfileView,
} from "@clerk/expo/native-components";
import { useNavigation } from "@react-navigation/native";
import { Image } from "expo-image";
import { T, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { useManagedRelayEnvironments } from "../cloud/managedRelayState";
import { T3ConnectProfilePage } from "../cloud/T3ConnectProfilePage";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const USER_PROFILE_CUSTOM_PAGES = [
  {
    path: "t3-connect",
    label: "Portal Connect",
    icon: "globe",
    content: <T3ConnectProfilePage />,
  },
] satisfies UserProfileCustomPage[];

type AccountViewMode = "overview" | "machines" | "clerk-profile";

function accountInitials(name: string | null, email: string | null): string {
  const source = (name ?? email ?? "P").trim();
  const parts = source.split(/\s+/u).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

// Without cloud config the app has no entry point here and appLinking drops the deep link.
export function SettingsAuthRouteScreen() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsAuthRouteScreen /> : null;
}

function ConfiguredSettingsAuthRouteScreen() {
  const gt = useGT();
  const { isLoaded, isSignedIn, signOut } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const navigation = useNavigation();
  const managedEnvironments = useManagedRelayEnvironments();
  const handleHostBack = () => navigation.goBack();
  // Once signed in, stay on the signed-in view so signing out pops back instead of
  // flashing the sign-in form.
  const [hasBeenSignedIn, setHasBeenSignedIn] = useState(isSignedIn === true);
  if (isSignedIn && !hasBeenSignedIn) setHasBeenSignedIn(true);
  const [mode, setMode] = useState<AccountViewMode>("overview");
  const [isSigningOut, setIsSigningOut] = useState(false);

  // Clerk reports sign-out only through its auth store (the native profile view
  // and the Portal Connect page can both sign out), so this follows that store.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops the navigator when Clerk's auth store reports a sign-out from the profile view or Connect page
  useEffect(() => {
    if (hasBeenSignedIn && isLoaded && isSignedIn === false) {
      navigation.goBack();
    }
  }, [hasBeenSignedIn, isLoaded, isSignedIn, navigation]);

  if (!isLoaded) {
    return <View collapsable={false} className="flex-1 overflow-hidden bg-sheet" />;
  }

  if (!hasBeenSignedIn) {
    return (
      <View collapsable={false} className="flex-1 overflow-hidden bg-sheet">
        <AuthView isDismissible={false} onHostBack={handleHostBack} />
      </View>
    );
  }

  if (mode === "clerk-profile") {
    return (
      <View collapsable={false} className="flex-1 overflow-hidden bg-sheet">
        <UserProfileView
          customPages={USER_PROFILE_CUSTOM_PAGES}
          isDismissible={false}
          onHostBack={() => setMode("overview")}
        />
      </View>
    );
  }

  if (mode === "machines") {
    return (
      <SettingsScreen title={gt`Portal Connect`} onBack={() => setMode("overview")}>
        <T3ConnectProfilePage />
      </SettingsScreen>
    );
  }

  const primaryEmail =
    user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses?.[0]?.emailAddress ?? null;
  const fullName =
    user?.fullName?.trim() ||
    [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() ||
    user?.username?.trim() ||
    primaryEmail?.split("@")[0] ||
    gt`Portal Account`;
  const imageUrl = user?.hasImage && user.imageUrl ? user.imageUrl : null;
  const initials = accountInitials(fullName, primaryEmail);
  const linkedMachinesCount =
    managedEnvironments.data?.filter(
      (environment) => environment.endpoint.providerKind === "cloudflare_tunnel",
    ).length ?? null;
  const isConnected = linkedMachinesCount !== null && linkedMachinesCount > 0;

  const confirmSignOut = () => {
    Dialog.confirm({
      title: gt`Sign out of Portal?`,
      message: gt`You will need to sign in again to connect to your Portal Connect machines and receive push notifications.`,
      confirmText: gt`Sign out`,
      destructive: true,
      onConfirm: () => {
        setIsSigningOut(true);
        void signOut().finally(() => setIsSigningOut(false));
      },
    });
  };

  return (
    <SettingsScreen title={gt`Portal Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-sheet"
        contentContainerClassName="gap-5 px-5 pt-4 pb-10"
      >
        <View collapsable={false} className="gap-3.5 rounded-[26px] bg-grouped-card p-5">
          <View collapsable={false} className="flex-row items-center gap-3.5">
            <View collapsable={false} className="relative">
              {imageUrl ? (
                <Image
                  source={{ uri: imageUrl }}
                  style={{ width: 52, height: 52, borderRadius: 26 }}
                />
              ) : (
                <View
                  collapsable={false}
                  className="h-[52px] w-[52px] items-center justify-center rounded-full bg-subtle"
                >
                  <Text className="text-lg font-t3-bold text-foreground">{initials}</Text>
                </View>
              )}
              <View
                collapsable={false}
                className={`absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-grouped-card ${
                  isConnected ? "bg-success" : "bg-foreground-muted"
                }`}
              />
            </View>
            <View collapsable={false} className="min-w-0 flex-1 gap-0.5">
              <Text className="text-lg font-t3-bold text-foreground" numberOfLines={1}>
                {fullName}
              </Text>
              {primaryEmail ? (
                <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                  {primaryEmail}
                </Text>
              ) : null}
            </View>
          </View>
          <View
            collapsable={false}
            className="flex-row items-center gap-2 rounded-2xl bg-subtle px-3.5 py-2"
          >
            <View
              collapsable={false}
              className={`h-2 w-2 rounded-full ${
                isConnected ? "bg-success" : "bg-foreground-muted"
              }`}
            />
            <Text className="text-xs font-medium text-foreground-muted">
              {linkedMachinesCount !== null && linkedMachinesCount > 0 ? (
                gt`Connected · ${{ count: linkedMachinesCount }} linked`
              ) : (
                <T>No machines linked to Portal Connect yet</T>
              )}
            </Text>
          </View>
        </View>

        <SettingsSection title={gt`Portal Connect`}>
          <SettingsRow
            icon="globe"
            label={gt`Portal Connect & machines`}
            value={linkedMachinesCount !== null ? `${linkedMachinesCount}` : undefined}
            valuePosition="trailing"
            onPress={() => setMode("machines")}
          />
          <SettingsRow
            icon="bell.badge"
            label={gt`Notifications & this device`}
            onPress={() => navigation.navigate("SettingsNotifications")}
          />
        </SettingsSection>

        <SettingsSection title={gt`Account`}>
          <SettingsRow
            icon="person.crop.circle"
            label={gt`Account & sign-in methods`}
            onPress={() => setMode("clerk-profile")}
          />
        </SettingsSection>

        <Button
          label={gt`Sign out`}
          tone="danger"
          fullWidth
          loading={isSigningOut}
          onPress={confirmSignOut}
        />
      </ScrollView>
    </SettingsScreen>
  );
}
