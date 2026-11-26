
import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { supabase } from "../lib/supabase";
import { RushToday } from "../components/rush-today";

const C = {
  bg: "#09090F",
  card: "#14141E",
  border: "#292936",
  purple: "#A78BFA",
  purpleDark: "#7053D8",
  white: "#F8F7FC",
  muted: "#9896A8",
  green: "#58D9A5",
  red: "#FF8E9A",
};

export default function HomeScreen() {
  const [session, setSession] = useState<Session | null>(
    null
  );
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;

    supabase.auth
      .getSession()
      .then(({ data, error: authError }) => {
        if (!mounted) return;

        if (authError) {
          setError(authError.message);
        }

        setSession(data.session);
        setInitializing(false);
      })
      .catch(() => {
        if (!mounted) return;
        setError("Impossible de vérifier ta session.");
        setInitializing(false);
      });

    const { data: listener } =
      supabase.auth.onAuthStateChange(
        (_event, nextSession) => {
          if (!mounted) return;

          setSession(nextSession);
          setInitializing(false);
        }
      );

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function login() {
    if (loading) return;

    if (!email.trim() || !password) {
      setError(
        "Renseigne ton adresse e-mail et ton mot de passe."
      );
      return;
    }

    setLoading(true);
    setError("");

    try {
      const { error: loginError } =
        await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });

      if (loginError) {
        setError(loginError.message);
      } else {
        setPassword("");
      }
    } catch {
      setError("Connexion impossible. Réessaie.");
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    if (loading) return;

    setLoading(true);
    setError("");

    try {
      const { error: logoutError } =
        await supabase.auth.signOut();

      if (logoutError) {
        setError(logoutError.message);
      }
    } catch {
      setError("Déconnexion impossible.");
    } finally {
      setLoading(false);
    }
  }

  if (initializing) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loading}>
          <Text style={styles.brand}>RUSH</Text>
          <ActivityIndicator
            color={C.purple}
            size="large"
          />
          <Text style={styles.muted}>
            Chargement de ton espace...
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.container}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={
            Platform.OS === "ios" ? "padding" : undefined
          }
        >
          <ScrollView
            contentContainerStyle={styles.loginContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.logoBox}>
              <Text style={styles.logoLetter}>R</Text>
            </View>

            <Text style={styles.loginBrand}>RUSH</Text>

            <Text style={styles.tagline}>
              ORGANISE. AVANCE. RECOMMENCE.
            </Text>

            <View style={styles.loginIntroduction}>
              <Text style={styles.eyebrow}>
                BIENVENUE SUR RUSH
              </Text>

              <Text style={styles.title}>
                Reprends le contrôle.
              </Text>

              <Text style={styles.description}>
                Connecte-toi avec ton compte RUSH
                pour retrouver ton espace personnel.
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.fieldLabel}>
                ADRESSE E-MAIL
              </Text>

              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="ton@email.com"
                placeholderTextColor={C.muted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                editable={!loading}
              />

              <Text style={styles.fieldLabel}>
                MOT DE PASSE
              </Text>

              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder="Ton mot de passe"
                placeholderTextColor={C.muted}
                secureTextEntry
                autoComplete="password"
                editable={!loading}
                onSubmitEditing={login}
              />

              {!!error && (
                <Text style={styles.error}>{error}</Text>
              )}

              <Pressable
                onPress={login}
                disabled={loading}
                style={styles.primaryButton}
              >
                {loading ? (
                  <ActivityIndicator color={C.white} />
                ) : (
                  <Text style={styles.primaryText}>
                    Se connecter
                  </Text>
                )}
              </Pressable>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  const preferredName = session.user.user_metadata?.first_name ?? session.user.user_metadata?.display_name;
  const name = typeof preferredName === "string" ? preferredName.trim().slice(0, 40) : undefined;
  return <RushToday key={session.user.id} owner={session.user.id} name={name}
    signingOut={loading} signOut={() => void logout()} authError={error} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    flex: 1,
    backgroundColor: C.bg,
  },
  muted: { color: C.muted, fontSize: 14 },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 24,
  },
  content: {
    paddingHorizontal: 24,
    paddingTop: 26,
    paddingBottom: 56,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brand: {
    color: C.white,
    fontSize: 27,
    fontWeight: "900",
    letterSpacing: 4,
  },
  brandSubtitle: {
    color: C.muted,
    fontSize: 9,
    letterSpacing: 2,
    marginTop: 4,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: C.purpleDark,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: C.white,
    fontSize: 19,
    fontWeight: "800",
  },
  welcome: {
    marginTop: 55,
    marginBottom: 28,
  },
  eyebrow: {
    color: C.purple,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 2,
    marginBottom: 12,
  },
  title: {
    color: C.white,
    fontSize: 32,
    fontWeight: "800",
    letterSpacing: -0.8,
  },
  description: {
    color: C.muted,
    fontSize: 15,
    lineHeight: 23,
    marginTop: 12,
  },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 22,
    padding: 22,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginBottom: 22,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: C.green,
  },
  status: {
    color: C.green,
    fontSize: 12,
    fontWeight: "700",
  },
  fieldLabel: {
    color: C.muted,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginBottom: 12,
  },
  emailText: {
    color: C.white,
    fontSize: 16,
    fontWeight: "700",
  },
  sectionTitle: {
    color: C.white,
    fontSize: 21,
    fontWeight: "800",
    marginTop: 35,
    marginBottom: 18,
  },
  module: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 18,
    padding: 15,
    marginBottom: 12,
  },
  moduleIcon: {
    width: 49,
    height: 49,
    borderRadius: 14,
    backgroundColor: "#252035",
    alignItems: "center",
    justifyContent: "center",
  },
  moduleEmoji: { fontSize: 23 },
  moduleBody: {
    flex: 1,
    marginLeft: 15,
  },
  moduleTitle: {
    color: C.white,
    fontSize: 16,
    fontWeight: "700",
  },
  moduleSubtitle: {
    color: C.muted,
    fontSize: 12,
    marginTop: 5,
  },
  moduleArrow: {
    fontSize: 28,
    color: C.purple,
    marginHorizontal: 4,
  },
  logoutButton: {
    marginTop: 28,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 15,
    paddingVertical: 17,
    alignItems: "center",
  },
  logoutText: {
    color: C.muted,
    fontSize: 14,
    fontWeight: "700",
  },
  footer: {
    color: C.muted,
    fontSize: 10,
    letterSpacing: 2,
    textAlign: "center",
    marginTop: 34,
  },
  pressed: { opacity: 0.65 },
  loginContent: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 26,
    paddingVertical: 35,
  },
  logoBox: {
    width: 74,
    height: 74,
    backgroundColor: C.purpleDark,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  logoLetter: {
    color: C.white,
    fontSize: 43,
    fontWeight: "900",
    fontStyle: "italic",
  },
  loginBrand: {
    color: C.white,
    fontSize: 40,
    fontWeight: "900",
    letterSpacing: 7,
    textAlign: "center",
    marginTop: 22,
  },
  tagline: {
    color: C.muted,
    textAlign: "center",
    fontSize: 9,
    letterSpacing: 2,
    marginTop: 10,
  },
  loginIntroduction: {
    marginTop: 48,
    marginBottom: 28,
  },
  input: {
    backgroundColor: C.bg,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 16,
    paddingVertical: 15,
    color: C.white,
    fontSize: 15,
    marginBottom: 22,
  },
  error: {
    color: C.red,
    fontSize: 12,
    lineHeight: 20,
    marginVertical: 12,
  },
  primaryButton: {
    backgroundColor: C.purpleDark,
    borderRadius: 14,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: {
    color: C.white,
    fontSize: 15,
    fontWeight: "800",
  },
});
