# Guide réseau : jouer à sa Xbox partout sans latence ni perte de qualité

L'extension Chrome et le companion macOS éliminent tous les goulots d'étranglement logiciels (profils H.264, bitrate bridé, jitter buffer, `awdl0`, App Nap). Il reste la couche réseau physique selon l'endroit où vous jouez.

## 1. À la maison (objectif : < 10 ms total, 1080p HQ solide)

1. **Xbox en Ethernet Gigabit** sur la box/routeur. Ne laissez jamais la console en Wi-Fi si vous voulez zéro gigue.
2. **IP fixe + UDP 9002** : assignez une IP locale fixe (bail DHCP statique) à la Xbox et vérifiez que UPnP est actif ou redirigez `UDP 9002` vers la Xbox.
3. **IPv6 activé sur la box** (Freebox, Livebox, Bbox, SFR) : permet des connexions directes sans NAT IPv4. XPlay Zero trie automatiquement les candidats ICE IPv6 en priorité.
4. **Mac sur Wi-Fi 5 GHz / 6 GHz ou Ethernet USB-C** : séparez le SSID 2.4 GHz et 5 GHz sur votre box si votre Mac bascule sur le 2.4 GHz.
5. **Mode Turbo actif** : coupe `awdl0` pour supprimer les micro-coupures de 50-100 ms toutes les secondes sur macOS.

## 2. Hors de chez soi — 4G/5G ou Wi-Fi d'un ami

1. Lancez `xplay-zero doctor` avant la session.
2. Regardez deux lignes :
   - `NAT IPv4 (STUN)` : si vous voyez **Cone / Ouvert**, la connexion P2P directe vers votre Xbox fonctionne sans relais TURN.
   - Si vous voyez **Symétrique / CGNAT** (fréquent en 4G/5G), vérifiez `IPv6 direct (STUN)` : si IPv6 est disponible chez vous ET sur le téléphone/Wi-Fi, le flux passe en direct par IPv6.
3. En partage de connexion iPhone/Android vers le Mac : utilisez le **câble USB-C** plutôt que le Wi-Fi du téléphone (évite la double contention radio + recharge le Mac).

## 3. Réseaux hostiles (hôtel, fac, entreprise bloquant UDP 9002)

Si `xplay-zero doctor` indique **UDP bloqué** ou **NAT Symétrique sans IPv6**, la session WebRTC retombe sur un relais TURN Microsoft (latence +30 à +80 ms, débit bridé).

Solution : montez un **subnet router Tailscale** sur un appareil toujours allumé chez vous (Raspberry Pi, Apple TV, NAS, ou Mac fixe) :

1. Installez Tailscale sur l'appareil à la maison et activez le routage du sous-réseau local (exemple `192.168.1.0/24`) :
   ```bash
   tailscale up --advertise-routes=192.168.1.0/24
   ```
2. Approuvez la route dans la console Tailscale.
3. Activez Tailscale sur votre Mac en déplacement.
4. XPlay Zero injecte automatiquement l'IP locale de votre console (`serverDetails` + port `9002`) dans les candidats ICE : le trafic WebRTC passe directement par le tunnel UDP WireGuard de Tailscale vers votre Xbox, sans relais TURN.

## 4. Bufferbloat et manette

- **Bufferbloat** : si quelqu'un télécharge sur le même réseau, activez **SQM (CAKE / FQ_CODEL)** sur votre routeur (ou OpenWrt) pour garder une latence constante sous charge.
- **Manette Xbox sur Mac** : le câble **USB-C** donne ~1 à 2 ms de latence d'entrée constante (taux de sondage stable). Le Bluetooth macOS ajoute ~8 à 15 ms et peut subir des interférences quand `awdl0` ou d'autres périphériques BT scannent.
