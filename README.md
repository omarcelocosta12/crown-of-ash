# Crown of Ash

A 3D fantasy RPG that runs in the browser. Four lands, seven classes, five dungeons and a story with an ending. No download and no account.

### [▶ Play it now](https://crownofash.app) · [See the trailer page](https://crownofash.app/presentation/)

You need a computer with a mouse and a keyboard. Chrome is the browser it has been tested in most.

[![Running, fighting and crossing the four lands](media/opening.gif)](https://crownofash.app/presentation/)

| | |
|---|---|
| ![The Long Evening, a tavern full of people](media/tavern.jpg) | ![A rider crossing Goldenvale](media/gallop.jpg) |
| ![The gate of the Coldspire Bastion in the Coldcrown Peaks](media/peaks.jpg) | ![Palewillow Marsh at dusk](media/marsh.jpg) |
| ![The Plateau of Broken Forges](media/plateau.jpg) | ![The Citadel](media/citadel.jpg) |
| ![Other wardens in the village square](media/others.jpg) | ![The Colossus, the first of the great enemies](media/colossus.jpg) |
| ![The Eclipse Warden in his round hall under the ground](media/warden.jpg) | ![The Colossus of Iron and Amber in the Obsidian Foundry](media/foundry.jpg) |

## The drawing in your journal

![A leaning needle of stone with a hole near its top, above the autumn trees of Goldenvale](media/first-shadow.jpg)

There is a torn page in your journal. It has no name on it, and the map has no marker for it. You can see the stone from the village square, and what the drawing is about you find out by going there.

<img src="media/torn-page.webp" width="420" alt="A torn page drawn in ink: a low sun, a needle of stone with a hole near its top, and a dotted line from the sun, through the hole, down to a golden circle in the shadow of the stone">

## What is in it

- Four lands of 510 × 510 m that you cross on foot or on a mount, with day, night, rain and snow.
- Seven classes with five abilities each and a talent tree of three paths. Enemies paint the ground before they strike, and what is painted is what hurts.
- Five dungeons, each built around one trick: water that rises, valves that move cold fire, sledges that only stop when something stops them. Once their story is done they can be walked again, at your level or harder.
- Eight trades that grow as you use them, from the pickaxe to the still. They are listed below.
- Great enemies that gather a blow you have to break, and lose patience if you take too long.
- Other players on the road, if you say yes: you see each other, you can wave, and you can ask for a duel. The server decides every blow, both fight with the same level and gear, and nobody loses anything.
- A tavern, three inns, notice boards with new work every morning, and a standing to earn with each of the four peoples.
- A village where people work, children play and people look for shelter when it rains.
- Saves in the browser, and in the cloud for whoever signs in with Google.

## The eight trades

![A ranger fishing in the lagoon of Goldenvale](media/fishing.jpg)

| Trade | How you practise it | What it gives |
|---|---|---|
| Mining | iron, copper and crystal from the start; tin, mistsilver and black glass once you are better | metal for the forge |
| Herb lore | herbs, glowcaps, lilies and sap | potions, meals and oils |
| Fishing | with a rod, at the rivers and the lagoon of Goldenvale; some fish only bite after dark | food, and draughts at the still |
| Skinning | with a knife, before the creature is gone | hide for grips and linings |
| Smithing | at Brites's forge | weapons, armour, tools and whetstones |
| Alchemy | at the still of a hermit | potions, draughts and oils for your weapon |
| Gemcraft | at Zulmira's wheel, on the Plateau | stones to set, three at a time |
| Cooking | at any campfire | meals that help you for ten minutes or more |

Each has five ranks. A better hand works faster, gets more and learns more recipes.

## What is new

**0.27.1, 1 January 2027**

- New films and pictures on the trailer page and here, taken in the game as it looks today, and a part about the bosses.

**0.27.0, 31 December 2026**

- A needle of stone that you can see from the village square, and a torn page about it in the journal.
- Worn stone and metal, rust on bare iron, and days that lean to amber and violet.
- You can see your hero run: capes stream to the side and robes are gathered up, so the legs no longer hide behind the cloth.
- Blows with more weight: whoever takes one flashes white, and only strong and critical ones stop or shake the picture.
- The game draws only what the camera can see. In Settings you can limit the frames a second and show the frame rate.

**0.26.1, 26 December 2026**

- The Berserker's and the Ashbinder's `T` makes everything else they do hurt 40% more for ten seconds.

**0.26.0, 26 December 2026**

- Every boss has at least four attacks in each half of its fight, with new movements. The Eclipse Warden has ten.
- A heavy blow on `T` that hits three times as hard, and five times on a boss when it follows a full row of blows.
- A shield that wears out, a camera that follows the boss you choose, and a Daylight Stone in every dungeon to leave whenever you like.

**0.25.2, 26 December 2026**

- Click an enemy from much further away to choose it before the fight begins. Whoever you choose always shows its name and health at the top.

**0.25.0, 26 December 2026**

- Every character has been painted again in one drawn style: heroes, armour, villagers, children and soldiers.
- Seven classes instead of nine. The Paladin's hammer went to the Oracle, who now chooses between a two-handed warhammer and a mace. A Rogue goes on as a Ranger, with the same level and belongings.
- The Arcanist holds the staff with both hands for heavy blows, and carries a flame over the open palm the rest of the time.
- Click an enemy to make it your target.

The number in the corner of the title screen opens the whole list.

## How it is made

The work behind this project was organising, directing and guiding AI through something long and complex. I decide where the game goes, play it and ask for corrections. Claude writes the code and models in Blender, and the automated tests have to pass before a version goes out.

The game is JavaScript, [Three.js](https://threejs.org/) and GLSL, built with Vite. There is no game engine and no physics library. Terrain, buildings, plants, water, sky and effects are generated in code when the page loads. The characters come from Blender scripts and from licensed packs.

It is published on Cloudflare Workers, with a D1 database for the online saves.

More than 870 automated tests run the rules without a screen. One of them walks every quest in order, and a script plays the whole story from the first conversation to the last boss, to show where the balance breaks.

## What you can read here

This repository is a window, not the whole game. The files in [`code/`](code/) are copies of parts I like, and they do not run by themselves.

| Where | What it does |
|---|---|
| [`src/camera/thirdPerson.js`](code/src/camera/thirdPerson.js) | the camera: it follows, climbs when there is a wall behind it, and never moves by itself while you hold the mouse |
| [`src/player/controller.js`](code/src/player/controller.js) | movement: running, sidestepping, jumping, slopes, ice and deep water |
| [`src/core/collision.js`](code/src/core/collision.js) | collisions, with no physics library |
| [`src/combat/`](code/src/combat/) | blows, parries, dodges, hit-stop and locking on to a target |
| [`src/core/composer.js`](code/src/core/composer.js) | the picture: HDR with four samples, corner shade, glow, grading and smoothing |
| [`src/shaders/`](code/src/shaders/) | water, ground, painted light, shadows, wind and the trail of a blade |
| [`src/world/fourLegs.js`](code/src/world/fourLegs.js) | how a deer or a dog walks without its feet sliding |
| [`tests/`](code/tests/) | the tests of the camera, the controls and the combat; `fairness.test.js` checks that every attack warns you in time to avoid it |

The full source, the models, the music, the story and the server stay in a private repository.

## Em português

RPG 3D que corre no browser, feito com Three.js: quatro terras, sete classes, cinco masmorras e uma história com fim. [Joga aqui](https://crownofash.app), num computador com rato e teclado. Este repositório é uma montra com imagens e partes do código; o jogo completo está num repositório privado.

## Credits

Created and directed by Marcelo Costa. Code, words and worlds written with Claude, by Anthropic. Voices and sounds by ElevenLabs; music by Google Gemini and ElevenLabs. The packs and artists behind the characters are named in the game, under Credits.

## Rights

© 2026 Marcelo Costa. All rights reserved. You may read this code and link to it. Please ask before you copy, change or publish any of it, or of the pictures. See [LICENSE](LICENSE).
