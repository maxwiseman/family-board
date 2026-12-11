use std::{
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::mpsc::Sender,
};

use ring::{digest, signature};
use velopack::{
    Error, UpdateCheck, UpdateManager, UpdateOptions, VelopackAsset, VelopackAssetFeed,
    bundle::Manifest,
    locator::{LocationContext, auto_locate_app_manifest},
    sources::UpdateSource,
};

const APP_ID: &str = "ai.maxw.family-board";
const MAX_FEED: u64 = 128 * 1024;
const MAX_PACKAGE: u64 = 256 * 1024 * 1024;

pub struct Updater {
    manager: UpdateManager,
    packages: PathBuf,
}

impl Updater {
    pub fn installed() -> Option<Self> {
        let base = option_env!("FAMILY_BOARD_UPDATE_URL")?.trim_end_matches('/');
        let key = hex::<32>(option_env!("FAMILY_BOARD_UPDATE_PUBLIC_KEY")?)?;
        if !base.starts_with("https://") {
            return None;
        }
        let channel = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("macos", "aarch64") => "mac-arm64",
            ("macos", "x86_64") => "mac-x64",
            ("windows", "x86_64") => "win-x64",
            _ => return None,
        };
        let locator = auto_locate_app_manifest(LocationContext::FromCurrentExe).ok()?;
        if locator.get_manifest_id() != APP_ID || locator.get_manifest_channel() != channel {
            return None;
        }
        let manager = UpdateManager::new(
            SignedSource {
                base: base.into(),
                channel,
                key,
                http: ureq::AgentBuilder::new()
                    .redirects(0)
                    .timeout(std::time::Duration::from_secs(90))
                    .build(),
            },
            Some(UpdateOptions {
                MaximumDeltasBeforeFallback: -1,
                ..UpdateOptions::default()
            }),
            None,
        )
        .ok()?;
        Some(Self {
            manager,
            packages: locator.get_packages_dir(),
        })
    }

    pub fn check(&self) -> Result<Option<VelopackAsset>, Error> {
        match self.manager.check_for_updates()? {
            UpdateCheck::UpdateAvailable(update) => {
                self.manager.download_updates(&update, None)?;
                let asset = update.TargetFullRelease;
                // Velopack skips the download when the cache already contains the file.
                verify_package(&self.packages.join(&asset.FileName), &asset)?;
                Ok(Some(asset))
            }
            UpdateCheck::NoUpdateAvailable | UpdateCheck::RemoteIsEmpty => Ok(None),
        }
    }

    pub fn install(&self, asset: &VelopackAsset) -> Result<(), Error> {
        verify_package(&self.packages.join(&asset.FileName), asset)?;
        self.manager
            .wait_exit_then_apply_updates(asset, false, true, [] as [&str; 0])
    }
}

struct SignedSource {
    base: String,
    channel: &'static str,
    key: [u8; 32],
    http: ureq::Agent,
}

fn invalid(message: &str) -> Error {
    Error::InvalidPackage(message.into())
}

fn hex<const N: usize>(s: &str) -> Option<[u8; N]> {
    if s.len() != N * 2 || !s.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mut bytes = [0; N];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(bytes)
}

fn signed_bytes(channel: &str, data: &[u8]) -> Vec<u8> {
    let mut message = format!("family-board-updates-v1:{channel}\n").into_bytes();
    message.extend_from_slice(data);
    message
}

fn verify_feed(
    key: &[u8; 32],
    channel: &str,
    data: &[u8],
    sig: &[u8],
) -> Result<VelopackAssetFeed, Error> {
    signature::UnparsedPublicKey::new(&signature::ED25519, key)
        .verify(&signed_bytes(channel, data), sig)
        .map_err(|_| invalid("Release signature could not be verified"))?;
    let feed: VelopackAssetFeed = serde_json::from_slice(data)?;
    if feed.Assets.len() > 1 {
        return Err(invalid("Each channel must have at most one full release"));
    }
    for item in &feed.Assets {
        if item.PackageId != APP_ID
            || item.Type != "Full"
            || !item.FileName.ends_with("-full.nupkg")
            || !item
                .FileName
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".-_".contains(&c))
            || item.FileName.starts_with('.')
            || item.Size == 0
            || item.Size > MAX_PACKAGE
            || hex::<32>(&item.SHA256).is_none()
        {
            return Err(invalid("Release metadata did not match Family Board"));
        }
    }
    Ok(feed)
}

fn verify_package(path: &Path, asset: &VelopackAsset) -> Result<(), Error> {
    let mut file = File::open(path)?;
    if file.metadata()?.len() != asset.Size {
        return Err(invalid("Downloaded update has the wrong size"));
    }
    let mut sha = digest::Context::new(&digest::SHA256);
    let mut buf = [0; 64 * 1024];
    let mut remaining = asset.Size;
    while remaining > 0 {
        let length = remaining.min(buf.len() as u64) as usize;
        file.read_exact(&mut buf[..length])?;
        sha.update(&buf[..length]);
        remaining -= length as u64;
    }
    if hex::<32>(&asset.SHA256).as_ref().map(|d| &d[..]) != Some(sha.finish().as_ref()) {
        return Err(invalid("Downloaded update failed integrity verification"));
    }
    Ok(())
}

impl SignedSource {
    fn read(&self, name: &str, max: u64) -> Result<Vec<u8>, Error> {
        let mut bytes = Vec::new();
        self.http
            .get(&format!("{}/{}/{}", self.base, self.channel, name))
            .call()
            .map_err(|e| Error::Other(e.to_string()))?
            .into_reader()
            .take(max + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > max {
            return Err(invalid("Update feed is too large"));
        }
        Ok(bytes)
    }
}

impl UpdateSource for SignedSource {
    fn get_release_feed(
        &self,
        channel: &str,
        _: &Manifest,
        _: &str,
    ) -> Result<VelopackAssetFeed, Error> {
        if channel != self.channel {
            return Err(invalid("Incorrect update channel"));
        }
        // Use one envelope so publishing cannot race separate feed/signature reads.
        #[derive(serde::Deserialize)]
        struct Envelope {
            feed: String,
            signature: String,
        }
        let envelope: Envelope =
            serde_json::from_slice(&self.read("signed-release.json", MAX_FEED)?)?;
        let sig = hex::<64>(&envelope.signature).ok_or_else(|| invalid("Malformed signature"))?;
        verify_feed(&self.key, channel, envelope.feed.as_bytes(), &sig)
    }

    fn download_release_entry(
        &self,
        asset: &VelopackAsset,
        path: &Path,
        progress: Option<Sender<i16>>,
    ) -> Result<(), Error> {
        let response = self
            .http
            .get(&format!(
                "{}/{}/{}",
                self.base, self.channel, asset.FileName
            ))
            .call()
            .map_err(|e| Error::Other(e.to_string()))?;
        let size = io::copy(
            &mut response.into_reader().take(asset.Size + 1),
            &mut File::create(path)?,
        )?;
        if size != asset.Size {
            return Err(invalid("Downloaded update has the wrong size"));
        }
        verify_package(path, asset)?;
        if let Some(tx) = progress {
            let _ = tx.send(100);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    #[test]
    fn only_pinned_signature_and_matching_channel_are_accepted() {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let key = pair.public_key().as_ref().try_into().unwrap();
        let bytes = br#"{"Assets":[]}"#;
        let sig = pair.sign(&signed_bytes("mac-arm64", bytes));
        assert!(verify_feed(key, "mac-arm64", bytes, sig.as_ref()).is_ok());
        assert!(verify_feed(key, "win-x64", bytes, sig.as_ref()).is_err());
        assert!(verify_feed(key, "mac-arm64", b"{}", sig.as_ref()).is_err());
        assert!(verify_feed(&[0; 32], "mac-arm64", bytes, sig.as_ref()).is_err());
    }

    #[test]
    fn updater_checks_and_downloads_from_the_signed_channel() {
        use std::{
            fs,
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            thread,
        };
        use velopack::locator::VelopackLocatorConfig;

        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let key = pair.public_key().as_ref().try_into().unwrap();
        let package = b"example package payload";
        let hash = |alg| {
            digest::digest(alg, package)
                .as_ref()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        };
        let sha256 = hash(&digest::SHA256);
        // The Velopack downloader requires a SHA-1 field in addition to the enforced SHA-256.
        let sha1 = hash(&digest::SHA1_FOR_LEGACY_USE_ONLY);
        let asset = VelopackAsset {
            PackageId: APP_ID.into(),
            Version: "0.2.0".into(),
            Type: "Full".into(),
            FileName: "family-board-0.2.0-full.nupkg".into(),
            SHA256: sha256,
            SHA1: sha1,
            Size: package.len() as u64,
            ..Default::default()
        };
        let feed = serde_json::to_string(&VelopackAssetFeed {
            Assets: vec![asset.clone()],
        })
        .unwrap();
        let sig = pair.sign(&signed_bytes("mac-arm64", feed.as_bytes()));
        let envelope = serde_json::to_vec(&serde_json::json!({
            "feed": feed,
            "signature": sig.as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>(),
        }))
        .unwrap();

        let dir = std::env::temp_dir().join(format!("family-board-updater-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let packages = dir.join("packages");
        fs::create_dir(&packages).unwrap();
        let manifest = dir.join("sq.version");
        fs::write(&manifest, format!("<package><metadata><id>{APP_ID}</id><version>0.1.0</version><channel>mac-arm64</channel></metadata></package>")).unwrap();
        let updater_path = dir.join("unused-updater");
        File::create(&updater_path).unwrap();

        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        let file_name = asset.FileName.clone();
        let serve = thread::spawn(move || {
            for (name, bytes) in [
                ("signed-release.json", envelope.as_slice()),
                (&file_name, package.as_slice()),
            ] {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with(&format!("GET /mac-arm64/{name} ")));
                while !line.trim().is_empty() {
                    line.clear();
                    reader.read_line(&mut line).unwrap();
                }
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                )
                .unwrap();
                stream.write_all(bytes).unwrap();
            }
        });
        let updater = Updater {
            manager: UpdateManager::new(
                SignedSource {
                    base,
                    channel: "mac-arm64",
                    key,
                    http: ureq::AgentBuilder::new()
                        .try_proxy_from_env(false)
                        .timeout(std::time::Duration::from_secs(5))
                        .build(),
                },
                None,
                Some(VelopackLocatorConfig {
                    RootAppDir: dir.clone(),
                    UpdateExePath: updater_path,
                    PackagesDir: packages.clone(),
                    ManifestPath: manifest,
                    CurrentBinaryDir: dir.clone(),
                    IsPortable: true,
                }),
            )
            .unwrap(),
            packages: packages.clone(),
        };
        let result = updater.check().unwrap().unwrap();
        serve.join().unwrap();
        assert_eq!(result.Version, "0.2.0");
        assert_eq!(fs::read(packages.join(&result.FileName)).unwrap(), package);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cached_update_must_still_match_the_signed_package_digest() {
        let path =
            std::env::temp_dir().join(format!("family-board-package-check-{}", std::process::id()));
        let mut file = File::options()
            .write(true)
            .create_new(true)
            .open(&path)
            .unwrap();
        use std::io::Write;
        file.write_all(b"test bytes").unwrap();
        drop(file);

        let asset = VelopackAsset {
            Size: 10,
            SHA256: digest::digest(&digest::SHA256, b"test bytes")
                .as_ref()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
            ..Default::default()
        };
        let good = verify_package(&path, &asset);
        std::fs::write(&path, b"fake bytes").unwrap();
        let corrupt = verify_package(&path, &asset);
        std::fs::remove_file(path).unwrap();
        assert!(good.is_ok());
        assert!(corrupt.is_err());
    }

    #[test]
    fn signed_feed_cannot_reference_a_path_or_use_weak_hashes() {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let key = pair.public_key().as_ref().try_into().unwrap();
        for (file, hash, allowed) in [
            ("release-full.nupkg", "ab".repeat(32), true),
            ("../release-full.nupkg", "ab".repeat(32), false),
            ("release-full.nupkg", "ab".repeat(20), false),
        ] {
            let bytes = serde_json::to_vec(&VelopackAssetFeed {
                Assets: vec![VelopackAsset {
                    PackageId: APP_ID.into(),
                    FileName: file.into(),
                    Type: "Full".into(),
                    SHA256: hash,
                    Size: 1,
                    ..Default::default()
                }],
            })
            .unwrap();
            let sig = pair.sign(&signed_bytes("mac-arm64", &bytes));
            assert_eq!(
                verify_feed(key, "mac-arm64", &bytes, sig.as_ref()).is_ok(),
                allowed
            );
        }
    }
}
