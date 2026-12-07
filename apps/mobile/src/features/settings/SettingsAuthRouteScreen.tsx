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
import {
  acceptManagedRelayEnvironmentGrantCommand,
  acceptManagedRelaySharedThreadCommand,
  declineManagedRelayEnvironmentGrantCommand,
  declineManagedRelaySharedThreadCommand,
  updateManagedRelayAccountPreferencesCommand,
  useManagedRelayAccountPreferences,
  useManagedRelayEnvironments,
  useManagedRelayEnvironmentsCatalog,
  useManagedRelayPeople,
  useManagedRelaySharedThreads,
} from "../cloud/managedRelayState";
import { T3ConnectProfilePage } from "../cloud/T3ConnectProfilePage";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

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
  const relayCatalog = useManagedRelayEnvironmentsCatalog();
  const sharedThreadsQuery = useManagedRelaySharedThreads();
  const peopleQuery = useManagedRelayPeople();
  const preferencesQuery = useManagedRelayAccountPreferences();
  const updatePreferences = useAtomCommand(updateManagedRelayAccountPreferencesCommand, {
    reportFailure: false,
  });
  const acceptInvite = useAtomCommand(acceptManagedRelayEnvironmentGrantCommand, {
    reportFailure: false,
  });
  const declineInvite = useAtomCommand(declineManagedRelayEnvironmentGrantCommand, {
    reportFailure: false,
  });
  const acceptSharedThread = useAtomCommand(acceptManagedRelaySharedThreadCommand, {
    reportFailure: false,
  });
  const declineSharedThread = useAtomCommand(declineManagedRelaySharedThreadCommand, {
    reportFailure: false,
  });
  const refreshDiscovery = useAtomCommand(relayEnvironmentDiscovery.refreshAfterMutation, {
    reportFailure: false,
  });
  const [respondingInviteId, setRespondingInviteId] = useState<string | null>(null);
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
  const circles = peopleQuery.data?.circles ?? [];
  const sharedMachines = relayCatalog.data?.shared ?? [];
  const pendingInvites = relayCatalog.data?.pendingInvites ?? [];
  const sharedThreads = sharedThreadsQuery.data?.shared ?? [];
  const pendingThreadInvites = sharedThreadsQuery.data?.pendingInvites ?? [];
  const requireShareApproval = preferencesQuery.data
    ? !preferencesQuery.data.autoAcceptShares
    : false;

  const handleRespondThreadInvite = async (shareId: string, action: "accept" | "decline") => {
    if (!sharedThreadsQuery.accountId) return;
    setRespondingInviteId(shareId);
    const result =
      action === "accept"
        ? await acceptSharedThread({ accountId: sharedThreadsQuery.accountId, shareId })
        : await declineSharedThread({ accountId: sharedThreadsQuery.accountId, shareId });
    setRespondingInviteId(null);
    if (result._tag === "Success") {
      sharedThreadsQuery.refresh();
    }
  };

  const handleToggleRequireApproval = async (nextRequired: boolean) => {
    if (!preferencesQuery.accountId) return;
    const result = await updatePreferences({
      accountId: preferencesQuery.accountId,
      autoAcceptShares: !nextRequired,
    });
    if (result._tag === "Success") {
      preferencesQuery.refresh();
    }
  };

  const handleRespondInvite = async (grantId: string, action: "accept" | "decline") => {
    if (!relayCatalog.accountId) return;
    setRespondingInviteId(grantId);
    const result =
      action === "accept"
        ? await acceptInvite({ accountId: relayCatalog.accountId, grantId })
        : await declineInvite({ accountId: relayCatalog.accountId, grantId });
    setRespondingInviteId(null);
    if (result._tag === "Success") {
      relayCatalog.refresh();
      void refreshDiscovery();
    }
  };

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
          {circles.length > 0 ? (
            <View collapsable={false} className="flex-row flex-wrap gap-1.5">
              {circles.map((circle) => (
                <View
                  key={circle.slug}
                  collapsable={false}
                  className="rounded-full bg-subtle px-2.5 py-1"
                >
                  <Text className="text-xs font-medium text-foreground">{circle.name}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {pendingInvites.length > 0 ? (
          <SettingsSection title={gt`Pending invites`}>
            {pendingInvites.map((invite) => (
              <View
                key={invite.grantId}
                collapsable={false}
                className="gap-2.5 border-b border-border/40 px-4 py-3.5 last:border-b-0"
              >
                <View collapsable={false} className="gap-0.5">
                  <Text className="text-sm font-semibold text-foreground">{invite.label}</Text>
                  <Text className="text-xs text-foreground-muted">
                    {gt`Shared by ${{ owner: invite.ownerDisplayName }}`}
                    {invite.scopeSummary ? ` · ${invite.scopeSummary}` : ""}
                  </Text>
                </View>
                <View collapsable={false} className="flex-row gap-2">
                  <View collapsable={false} className="flex-1">
                    <Button
                      label={gt`Decline`}
                      tone="secondary"
                      fullWidth
                      disabled={respondingInviteId === invite.grantId}
                      onPress={() => void handleRespondInvite(invite.grantId, "decline")}
                    />
                  </View>
                  <View collapsable={false} className="flex-1">
                    <Button
                      label={gt`Accept`}
                      fullWidth
                      loading={respondingInviteId === invite.grantId}
                      onPress={() => void handleRespondInvite(invite.grantId, "accept")}
                    />
                  </View>
                </View>
              </View>
            ))}
          </SettingsSection>
        ) : null}

        {pendingThreadInvites.length > 0 ? (
          <SettingsSection title={gt`Pending thread invites`}>
            {pendingThreadInvites.map((invite) => (
              <View
                key={invite.shareId}
                collapsable={false}
                className="gap-2.5 border-b border-border/40 px-4 py-3.5 last:border-b-0"
              >
                <View collapsable={false} className="gap-0.5">
                  <Text className="text-sm font-semibold text-foreground">
                    {invite.threadTitle}
                  </Text>
                  <Text className="text-xs text-foreground-muted">
                    {gt`Shared by ${{ owner: invite.ownerDisplayName }} · ${{ role: invite.role }}`}
                  </Text>
                </View>
                <View collapsable={false} className="flex-row gap-2">
                  <View collapsable={false} className="flex-1">
                    <Button
                      label={gt`Decline`}
                      tone="secondary"
                      fullWidth
                      disabled={respondingInviteId === invite.shareId}
                      onPress={() => void handleRespondThreadInvite(invite.shareId, "decline")}
                    />
                  </View>
                  <View collapsable={false} className="flex-1">
                    <Button
                      label={gt`Accept`}
                      fullWidth
                      loading={respondingInviteId === invite.shareId}
                      onPress={() => void handleRespondThreadInvite(invite.shareId, "accept")}
                    />
                  </View>
                </View>
              </View>
            ))}
          </SettingsSection>
        ) : null}

        {sharedThreads.length > 0 ? (
          <SettingsSection title={gt`Shared threads`}>
            {sharedThreads.map((shared) => (
              <SettingsRow
                key={shared.shareId}
                icon="bubble.left.and.bubble.right"
                label={shared.threadTitle}
                value={gt`${{ owner: shared.ownerDisplayName }} · ${{ role: shared.role }}`}
                valuePosition="below"
              />
            ))}
          </SettingsSection>
        ) : null}

        <SettingsSection title={gt`Portal Connect`}>
          <SettingsRow
            icon="globe"
            label={gt`Portal Connect & machines`}
            value={
              linkedMachinesCount !== null
                ? sharedMachines.length > 0
                  ? gt`${{ owned: linkedMachinesCount }} owned · ${{ shared: sharedMachines.length }} shared`
                  : `${linkedMachinesCount}`
                : undefined
            }
            valuePosition="trailing"
            onPress={() => setMode("machines")}
          />
          <SettingsSwitchRow
            icon="person.fill.checkmark"
            label={gt`Require approval for shares`}
            subtitle={gt`Hold incoming shared machines as invites until you accept`}
            value={requireShareApproval}
            disabled={!preferencesQuery.accountId || preferencesQuery.isPending}
            onValueChange={(nextValue) => void handleToggleRequireApproval(nextValue)}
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
