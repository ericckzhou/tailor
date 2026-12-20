// Vite reports packages from its emitted chunks, including bundled dev dependencies.
export function checkBundledLicenses(bundled, reviewed, lock) {
  for (const { name, version, identifier } of bundled) {
    if (!Object.hasOwn(reviewed, name)) {
      throw new Error(`Review the license for bundled frontend dependency ${name}@${version}`);
    }
    const locked = lock[`node_modules/${name}`];
    if (version !== locked?.version || identifier !== reviewed[name]) {
      throw new Error(`Bundled frontend dependency ${name}@${version} differs from its reviewed version or license`);
    }
  }
}
