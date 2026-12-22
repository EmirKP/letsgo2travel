# On-device video landmark suggestions

The iOS video picker checks the same eight or fewer frames used for text recognition. It compares the view with eight reference images bundled in the app. Image features stay in memory for one selection. Only the recognized IDs and filtered text labels cross into the app's review screen. There is no upload, network lookup or automatic save. A map search still requires a separate action.

## Reference images

The eight images in `ios/App/App/Assets.xcassets/VideoRef-*.imageset` are JPEG renditions of [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) photographs, scaled proportionally to at most 480 pixels on the long side, with orientation applied and metadata removed. The four new references use the existing city guide photographs at up to 288 pixels.

| ID | Original | Photographer |
| --- | --- | --- |
| eiffel | [Eiffel Tower south facing](https://commons.wikimedia.org/wiki/File:Eiffel_Tower_south_facing.jpg) | Tamahar12 |
| ayasofya | [AYASOFYA MANZARASI İstanbul](https://commons.wikimedia.org/wiki/File:AYASOFYA_MANZARASI_%C4%B0stanbul.jpg) | Elif rukiye ensaroğlu |
| colosseum | [Colosseum of Rome, Italy](https://commons.wikimedia.org/wiki/File:Colosseum_of_Rome,_Italy.jpg) | Wilfredor |
| pantheon | [Extérieur du Panthéon à Rome](https://commons.wikimedia.org/wiki/File:Ext%C3%A9rieur_du_Panth%C3%A9on_%C3%A0_Rome.jpg) | Van Der Meulen Christofle |
| mont-des-arts | [Mont des Arts](https://commons.wikimedia.org/wiki/File:Mont_des_Arts,_Brussels,_Belgium.jpg) | Julian Lupyan |
| fishermans-bastion | [Fisherman’s Bastion](https://commons.wikimedia.org/wiki/File:Fisherman%27s_Bastion_2014.jpg) | Perituss |
| helsinki-cathedral | [Kirkko3](https://commons.wikimedia.org/wiki/File:Kirkko3.png) | Manster323 |
| oslo-opera-house | [Oslo Opera House](https://commons.wikimedia.org/wiki/File:Oslo_Opera_House_-_2025.jpg) | Pierre Blaché |

## Limitations and checks

The comparison uses [Apple Vision feature prints](https://developer.apple.com/documentation/vision/vngenerateimagefeatureprintrequest) and [distance](https://developer.apple.com/documentation/vision/vnfeatureprintobservation/computedistance(_:to:)). The nearest candidate must be clearly separated from the runner-up and closer than the usual distance between the reference images. Agreement across two distinct frames is required except for a very close match. The cutoffs are conservative heuristics. They have no statistical confidence interpretation. A different angle, scene, lighting or tightly cropped view can miss a landmark, and a similar building can still be misidentified. Names are shown as suggestions that a person can reject or edit.

Run `node --test tests/ios-video-landmarks.mjs` for packaged assets and native boundaries. On macOS the same command also exercises the actual comparison and voting code with Vision. The known-image check only tests wiring. Independent video, heat, power and accuracy measurements on a real iPhone are still needed. The Android video reader continues to use text recognition.
