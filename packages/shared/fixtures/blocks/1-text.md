# Text blocks

```callout kind=tip title="Before you start"
Callouts hold **markdown**: a list,

- first point
- second with `code`
```

```callout
A callout with no title.
```

```callout kind=watch title="Gap in this report"
This bulletin does **not** list occupations in demand. I can't honestly draw a "hot jobs" list from it.
```

```callout kind=key title="Inactivity drives the gap"
Low-employment regions mostly have more people outside the labour market.
```

```callout kind=definition title="Economically inactive"
Aged 16 to 64, not in work and not looking.
```

```callout kind=example
North East: 70.2% employed, 5.3% unemployed.
```

```callout kind=note
Figures are seasonally adjusted.
```

```callout title="A title but no kind"
Shows an info icon beside the title.
```

```details summary="Why it works"
Hidden until tapped. It can hold *markdown* too.
```

```check
question: Which planet is largest?
options:
  - id: a
    label: Mars
    correct: false
    feedback: Mars is smaller than Earth.
  - id: b
    label: Jupiter
    correct: true
    feedback: Right, Jupiter is the largest.
explain: |
  Jupiter is more than twice as massive
  as all the other planets together.
```

```input trip
label: Where to?
kind: text
value: "Lisbon"
```

```input dates
label: Dates
kind: date
```

```input notes
label: Anything else
kind: long
```

```input pace
label: Pace
kind: choice
options: Relaxed, Busy, Packed
value: Busy
```

- [ ] Book flights
- [x] Renew passport
