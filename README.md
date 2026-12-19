# XPlay Zero

Optimiseur basse latence et qualité maximale pour Xbox Remote Play et Xbox Cloud Gaming (`https://play.xbox.com/fr-fr`) sur Google Chrome macOS.

## Pourquoi une architecture hybride

Un outil purement navigateur ne peut pas toucher à la pile Wi-Fi de macOS (`awdl0`), ni aux assertions d'énergie, ni aux flags GPU Chromium. Un outil purement macOS ne peut pas toucher au SDP WebRTC, au `jitterBufferTarget`, ni aux requêtes `play.xbox.com`.

XPlay Zero combine les deux en les synchronisant automatiquement :

1. **Extension Chrome MV3 (`extension/`)** :
   - Intercepte `play.xbox.com` dès `document_start` (`/sessions/home/*` et `/sessions/cloud/*`).
   - Débloque le profil **1080p HQ (`tizen`)** en Remote Play tout en préservant le **1440p natif** en Cloud Gaming.
   - Réordonne les codecs SDP pour prioriser **H.264 High Profile (`64xxxx`)** puis Main (`4dxxxx`) sans casser les payload types `rtx`.
   - Injecte `x-google-start-bitrate` (25 Mbps par défaut, configurable) et supprime le plafond restrictif `b=AS:` quand il est à 0.
   - Priorise les candidats ICE directs (`host` / `srflx`), **IPv6**, et injecte les adresses console + port UDP `9002` en Remote Play.
   - Pilote `receiver.jitterBufferTarget` et `receiver.playoutDelayHint` en temps réel via `AdaptiveJitterController` (0 ms sur lien propre, montée douce à 10-22 ms uniquement si perte/gigue réelle).
   - Force `AudioContext({ latencyHint: 0 })`, `useUnreliableInput = true` (UDP pur pour la manette), bloque la mise en pause au changement de fenêtre, et propose un shader **WebGPU CAS** optionnel.
   - Affiche un HUD télémétrie plat en jeu (`Ctrl+Shift+X`).

2. **Companion natif macOS Swift (`macos/`)** :
   - **AWDL Guard (`AF_ROUTE`)** : écoute le socket noyau `PF_ROUTE` sans polling CPU et coupe `awdl0` en < 2 ms à chaque réveil système (supprime les pics Wi-Fi de 50-100 ms toutes les secondes).
   - **Anti-veille (`IOPMAssertion`)** : empêche la mise en veille écran/système et l'App Nap pendant les sessions.
   - **Bridge loopback sécurisé (`127.0.0.1:47891`)** : activé automatiquement dès qu'un stream démarre sur `play.xbox.com`, avec validation `Host`/`Origin` et watchdog 30 s.
   - **Diagnostic réseau (`xplay-zero doctor`)** : analyse Wi-Fi 2.4/5/6 GHz (RSSI/SNR/TxRate), `awdl0`, ping passerelle & Internet, client STUN UDP natif (RFC 5389) pour détecter NAT Symétrique / CGNAT et IPv6 direct, et état Tailscale.
   - **Menu Bar macOS native (`XPlayZero.app`)** + lanceur Chrome dédié (`--app=https://play.xbox.com/fr-fr`).

## Installation

Prérequis : macOS 14+, Xcode Command Line Tools (`swift`), Node.js 18+, Google Chrome.

```bash
git clone https://github.com/TheHackermanis/xplay-zero.git
cd xplay-zero
./scripts/install.sh
```

Pour autoriser la coupure instantanée d'`awdl0` sans taper votre mot de passe à chaque session :

```bash
./scripts/setup-awdl-permissions.sh
```

Charger l'extension dans Chrome :
1. Ouvrez `chrome://extensions`
2. Activez **Mode développeur**
3. Cliquez sur **Charger l'extension non empaquetée** et sélectionnez le dossier `extension/dist`

## Utilisation

- Lancez `/Applications/XPlayZero.app` (icône manette dans la barre de menus) ou `xplay-zero turbo` dans Terminal.
- Ouvrez `https://play.xbox.com/fr-fr` (ou cliquez sur **Ouvrir play.xbox.com**).
- Dès qu'un jeu démarre, l'extension déclenche automatiquement `AWDL OFF` et le verrou anti-veille, puis restaure macOS à la fermeture.
- Raccourci en jeu : `Ctrl+Shift+X` pour afficher/masquer le HUD.
- Diagnostic partout avant de jouer : `xplay-zero doctor`.

Consultez [docs/PARTOUT_GUIDE.md](docs/PARTOUT_GUIDE.md) pour la configuration réseau optimale à la maison, en 4G/5G et sur réseaux filtrés.
