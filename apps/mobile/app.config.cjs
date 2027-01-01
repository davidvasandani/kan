const { withEntitlementsPlist, withPodfile } = require("expo/config-plugins");

const configureApp = (config) => {
  const buildNumber = process.env.KAN_IOS_INTERNAL_BUILD_NUMBER;
  if (!buildNumber) return config;
  if (!/^[1-9][0-9]*$/.test(buildNumber)) {
    throw new Error("KAN_IOS_INTERNAL_BUILD_NUMBER must be a positive integer");
  }

  return withEntitlementsPlist(
    {
      ...config,
      scheme: ["kan", "dev.vasandani.kan"],
      ios: {
        ...config.ios,
        bundleIdentifier: "dev.vasandani.kan",
        buildNumber,
        usesAppleSignIn: false,
        config: {
          ...config.ios?.config,
          usesNonExemptEncryption: false,
        },
      },
      plugins: config.plugins.filter(
        (plugin) => plugin !== "expo-apple-authentication",
      ),
    },
    (nativeConfig) => {
      // Expo also applies this entitlement automatically when the module is
      // installed. The dedicated bundle uses browser sign-in with Apple.
      delete nativeConfig.modResults["com.apple.developer.applesignin"];
      return nativeConfig;
    },
  );
};

// The app's existing private group must stay first for SecureStore writes.
module.exports = ({ config }) => {
  const app = configureApp(config);
  const group = "$(AppIdentifierPrefix)" + app.ios.bundleIdentifier;
  app.ios.infoPlist = { ...app.ios.infoPlist, KanShareGroup: group + ".share" };
  app.ios.entitlements = {
    ...app.ios.entitlements,
    "keychain-access-groups": [group, group + ".share"],
  };
  return withPodfile(app, (mod) => {
    const hook = 'load File.join(__dir__, "../share-extension/target.rb")';
    if (!mod.modResults.contents.includes(hook)) {
      mod.modResults.contents += "\n" + hook + "\n";
    }
    return mod;
  });
};
