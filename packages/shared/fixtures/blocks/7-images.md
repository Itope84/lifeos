# Images: single, row, grid

A single picture from the chat's files:

![The coast at dusk, from the chat's files](img/coast.jpg)

```card
{"kind":"images","layout":"row","app":"Films","module":"Library","title":"New this week",
 "items":[{"src":"img/dusk.jpg","title":"Ridge","sub":"2025 · 1h 52m","say":"Play Ridge on the TV"},
  {"src":"img/meadow.jpg","title":"The Long Coast","sub":"2024 · 2h 08m"},
  {"src":"img/dusk.jpg","title":"Night Grass","sub":"2023"},
  {"src":"img/meadow.jpg","title":"Tree","sub":"2025"}],
 "link":{"label":"Open the library","url":"https://example.com/films"}}
```

```card
{"kind":"images","layout":"grid","title":"Under 4 hours from home",
 "items":[{"src":"img/coast.jpg","title":"Pembrokeshire coast","sub":"3h 40m · cliffs, beaches"},
  {"src":"img/hills.jpg","title":"Snowdonia","sub":"3h 10m · hikes","say":"Find places to stay in Snowdonia"},
  {"src":"img/hills.jpg","title":"Peak District","sub":"2h 30m · walks, pubs"},
  {"src":"img/coast.jpg","title":"North Norfolk","sub":"2h 50m · quiet beaches"}]}
```

A picture that can't load shows its caption and a placeholder:

![Missing picture](img/nope.jpg)
