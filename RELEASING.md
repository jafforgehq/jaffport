# Releasing

## macOS

Needs a `Developer ID Application` certificate in the keychain.

Store notarisation credentials once. `notarytool` asks for the Apple ID, an
[app-specific password](https://support.apple.com/102654) and the team ID:

```sh
xcrun notarytool store-credentials jaffport-notary
```

An App Store Connect **team** API key with Developer access works instead of the Apple ID.
Keep the `.p8` file outside the repository:

```sh
xcrun notarytool store-credentials jaffport-notary \
  --key <path to .p8> --key-id <key ID> --issuer <issuer ID>
```

Then build, sign, notarise and verify:

```sh
APPLE_KEYCHAIN_PROFILE=jaffport-notary npm run release:mac
```

The downloads appear in `release/`. `npm run dist:signed` signs without notarising, and
`npm run dist` makes an ad-hoc build that needs no certificate.

## Linux

`npm run dist:linux` builds the AppImage and `.deb` files; CI builds and starts them on Ubuntu
and keeps them as an artifact. Linux packages are not signed, so publish SHA-256 checksums with
them.
