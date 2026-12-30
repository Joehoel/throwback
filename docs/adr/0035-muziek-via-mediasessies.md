# Muziek via mediasessies

De app en de screensaver tonen het nummer dat op de tv speelt. De app hervat muziek
die het startscherm heeft onderbroken. Beide gebruiken de [mediasessies van Android](https://developer.android.com/reference/android/media/session/MediaSessionManager),
zodat Spotify en andere muziekapps werken zonder aparte koppeling.

## Waarom de muziek stopte

Op een KPN DIW7022 met Android 14 vraagt het startscherm bij Home blijvende audiofocus
voor de tv-weergave. Spotify kreeg het verlies 2 tot 3 ms later door en pauzeerde bij elke
van de vijf metingen op 25 december 2026. Throwback direct openen liet de muziek alle
vier de keren doorspelen. De app kan de pauze niet voorkomen, want die komt vóór het openen.
Audiofocus van het startscherm blokkeren via ADB laat tv en muziek door elkaar klinken.

## Wat we doen

- Hervat alleen muziek die de app zelf heeft zien spelen, die daarna pauzeerde en waarbij
  binnen 2,2 seconden een andere speler begon. In zes metingen startte de tv-weergave
  1,2 tot 1,8 seconde na Home. Zelf gepauzeerde muziek blijft daardoor stil.
- Herken ook een pauze die tot 3 seconden ná de start van de andere speler binnenkomt.
  Op een drukke tv meldde Spotify de pauze 1,7 seconde na het begin van de tv-weergave.
  Een speler die binnen een seconde na het begin van de muziek start, hoort bij de muziek zelf.
- Wacht tot de andere speler stopt. Hervat hooguit één keer en alleen binnen twee minuten.
- Hervat alleen sessies met muziek als audiotype en een artiest, om films en
  tv-zenders niet op de achtergrond te starten.
- Toon het nummer in rust naast het onderschrift, op hetzelfde kleurverloop.
- Bedien de muziek alleen in de balk die pijl omlaag opent. Links, rechts en OK blijven
  tijdens de Fotoshow voor de foto’s. De balk toont alleen knoppen die de muziekapp ondersteunt.
  Gepauzeerde muziek blijft in de balk als de app haar heeft zien spelen.
- Is er geen muziek te bedienen, toon dan alleen een Spotify-knop naast de fotoknoppen. Een afspeeltoets voor de
  [mediaknopontvanger](https://developer.android.com/media/legacy/media-buttons) van Spotify start
  de app op de achtergrond met het laatste nummer, terwijl de Fotoshow in beeld blijft. Verbinden via
  de mediabrowser weigert Spotify voor onbekende apps. Speelt er na 15 seconden niets, open dan
  Spotify zelf. Start nooit muziek zonder dat iemand op afspelen drukt.
- Hervat muziek die iemand in Throwback pauzeert nooit vanzelf.
- Vraag de toegang eenmalig. Android deelt sessies alleen met een app die toegang tot
  meldingen heeft. Het manifest sluit alle meldingstypen uit en de app leest ze niet.

## Grenzen

- Wie het startscherm verlaat voordat de tv-weergave begint, moet zelf hervatten.
- Wie zelf pauzeert en binnen ongeveer een seconde naar Home gaat, kan de muziek toch
  horen terugkomen. Android meldt de reden van een pauze niet.
- Toestellen met weinig geheugen en Android 10 of ouder [bieden deze toegang niet](https://developer.android.com/reference/android/service/notification/NotificationListenerService).
