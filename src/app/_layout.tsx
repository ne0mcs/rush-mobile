import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { RushBottomBar, RushNavigationProvider } from "../components/rush-navigation";

export default function RootLayout() {
  return (
    <RushNavigationProvider>
      <StatusBar style="light" />
      <View style={{ flex: 1, backgroundColor: "#09090F" }}>
        <Stack screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: "#09090F" },
          animation: "fade",
        }} />
        <RushBottomBar />
      </View>
    </RushNavigationProvider>
  );
}
