# Eén fotolaag op de schermklok

De app en de screensaver gebruiken dezelfde [weergavemodule](../../android/app/src/main/java/fyi/kuijper/throwback/render).
De fotobron levert een gedecodeerde bitmap en een foto-id aan `SlideImage`. De module
bereidt de portretachtergrond en de beweging eenmaal voor. De speler telt beide
bitmaps mee in het bestaande geheugenbudget. De weergave vraagt alleen om
`PhotoSurface(image, clock)`. Compose tekent het Onderschrift en de bediening erboven.

## Waarom deze aanpak

De oude experimentele lus sliep na elke tekening nog 16 ms. Bij 50 Hz is er per
beeld 20 ms beschikbaar, bij 60 Hz circa 16,7 ms. Tekentijd en wachttijd telden op.
De andere weergave animeerde twee lagen met elk hun eigen doorzichtigheid boven
zwart. Halverwege kon de overgang daardoor donkerder worden.

De nieuwe module gebruikt één [SurfaceView](https://developer.android.com/media/media3/ui/surface)
en vraagt op een eigen thread een [Choreographer-tijdstip](https://developer.android.com/games/develop/gameloops#choreographer)
per bewegend beeld. Een gemist beeld vertraagt de beweging niet. De [afspeelklok](../../android/app/src/main/java/fyi/kuijper/throwback/player/SlideClock.kt)
legt de duur vast bij het tonen van de Foto. Pauze bevriest zowel de beweging als
de tijd tot de volgende Foto. Na het verstrijken van de tijd blijft het laatste
beeld staan tot de bron de volgende Foto heeft vrijgegeven.

De eerste Foto is meteen zichtbaar. Bij een wissel blijft de uitgaande Foto onder
de nieuwe staan. De overgang duurt 1,5 seconde of 200 ms bij handmatig bladeren,
ook tijdens pauze. Bij snel bladeren blijft alleen de best zichtbare van de twee
Foto’s als achtergrond over. Voor een ondoorzichtig portret tekent de module de
wazige achtergrond uitsluitend buiten de scherpe Foto. Na stilstand vraagt de
module pas weer een beeld bij een wijziging. Bij het sluiten wacht de app tot het
laatste beeld is afgehandeld, zoals het [contract voor de fotolaag](https://developer.android.com/reference/android/view/SurfaceHolder.Callback#surfaceDestroyed(android.view.SurfaceHolder))
vereist.

## KPN TV+ en 4K

De [KPN TV+ Box DIW7022](https://community.kpn.com/kennisbank-kpn-tv-box-149/specificaties-kpn-tv-box-573098)
heeft 3 GB geheugen, een Mali-G31 MP2 en HDMI-uitvoer tot 4Kp60. Android kan apps
een lagere resolutie aanbieden. De [eerder onderzochte KPN-box](https://github.com/Joehoel/throwback/blob/4ed8ca429ad8e8cd684067e4f14250b921304298/android/app/src/main/java/fyi/kuijper/throwback/ui/surface/PhotoSurfaceView.kt#L28-L32)
meldde 1080p. [KPN rolt Android-versies gefaseerd uit](https://community.kpn.com/kennisbank-kpn-tv-box-en-tv-soundbox-167/updates-voor-je-kpn-tv-box-en-soundbox-zo-zit-het-659079).
De app blijft vanaf Android 8 werken met een [hardwarecanvas vanaf API 26](https://developer.android.com/reference/android/view/SurfaceHolder#lockHardwareCanvas())
en vooraf berekende vervaging, ook op Android 11.

- Laat de fotobuffer de afmetingen van het appvenster volgen tot 3840 × 2160.
  Een groter HDMI-signaal is geen reden om de buffer te vergroten. Gebruik de
  actieve schermmodus voor de verversingsfrequentie. Laat de HDMI-instelling ongemoeid.
- Een 32-bits beeldbuffer kost 31,6 MiB bij UHD en 7,9 MiB bij Full HD. Beperk de
  fotolaag op [toestellen met weinig geheugen](https://developer.android.com/training/tv/playback/memory)
  tot Full HD. Verlaag een grotere buffer ook wanneer tekenen niet lukt of als
  minstens 15 van 60 opeenvolgende tekenintervallen langer duren dan anderhalve
  schermperiode. Dit is een voorlopige grens. Blijf op die maat tot de weergave sluit.
- OneDrive houdt de bestaande aanvraag van maximaal 1920 × 1920 aan. [Graph kan
  afwijkende afmetingen leveren](https://learn.microsoft.com/graph/api/driveitem-list-thumbnails?view=graph-rest-1.0#example-5-requesting-custom-thumbnail-sizes).
  [Coil](https://github.com/coil-kt/coil/blob/3.7.0/coil-core/src/androidMain/kotlin/coil3/decode/BitmapFactoryDecoder.kt#L138-L142)
  hoeft kleinere Foto’s tijdens het decoderen niet te vergroten. Een UHD-buffer
  kan de beweging fijner weergeven, maar voegt geen detail toe aan de bronfoto.

Volg de [meetprocedure](../tv-testing.md#measure-photo-motion) voor de emulator en de KPN-box.

## Eerste meting op 23 december 2026

Op de Android TV-emulator (API 36, 1920 × 1080, 60 Hz) draaide dezelfde proef
drie keer per weergave. Vier dia’s van drie seconden wisselden twee vooraf geladen
testbeelden af, liggend en staand. Voor de oude weergaven is de proef aangepast
aan de aanroep op commit `9066b04`. We maten de Compose-laag voor de oude
standaardweergave en de aparte fotolaag voor de andere twee.

De tabel geeft het 95e en 99e percentiel van de tijd tussen twee gepresenteerde
beelden, in milliseconden per proef. Een korter interval betekent minder vertraging.

| Weergave | P95 per proef | P99 per proef |
| --- | --- | --- |
| Oude standaardweergave | 38, 46, 27 | 90, 74, 66 |
| Oude experimentele weergave op 1080p | 20, 62, 36 | 34, 114, 66 |
| Nieuwe weergave | 28, 25, 20 | 40, 42, 31 |

De nieuwe weergave haalde de streefwaarde van minder dan 25 ms voor P95 in
één van drie proeven. De belasting van de computer varieerde tijdens de metingen.
Daarom zijn de verschillen indicatief.

Op een aparte Android TV-emulator (API 36, 3840 × 2160, 60 Hz) slaagden alle
21 Android-tests. Aan het einde van de bewegingsproef waren de actieve
schermmodus, de app en de fotobuffer alle drie 3840 × 2160.

## Terug uit Instellingen op de KPN TV+ Box

De geteste DIW7022 met Android 14 gaf 3840 × 2160 bij 50 Hz door via HDMI.
Android bood de app 1920 × 1080 aan. Bij terugkeer uit Instellingen vroeg de
app opnieuw een 4K-buffer aan. Een effen blauw testbeeld vulde op de tv maar
een kwart van het scherm, terwijl `PixelCopy` in alle vier de hoeken van de
buffer blauw mat. Na terugschakelen naar Full HD vulde de foto het scherm.

Met de buffer op de maat van het appvenster vulde hetzelfde testbeeld bij
beide herhalingen direct het hele scherm. Bij de gewone Fotoshow bevestigde
SurfaceFlinger dat de 1920 × 1080-buffer het volledige uitvoervlak van
3840 × 2160 besloeg. De 4K-emulator met een even groot appvenster behield
zijn 4K-buffer. De vloeiendheid en de grens voor terugschakelen in een echt
4K-venster blijven afzonderlijke meetpunten.
