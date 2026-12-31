module.exports = ({ config }) => {
  const buildNumber = process.env.KAN_IOS_INTERNAL_BUILD_NUMBER;
  if (!buildNumber) return config;
  if (!/^[1-9][0-9]*$/.test(buildNumber)) {
    throw new Error("KAN_IOS_INTERNAL_BUILD_NUMBER must be a positive integer");
  }

  return {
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
  };
};
