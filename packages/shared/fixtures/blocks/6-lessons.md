# Lessons: steps, cases, sim

```steps
title: Summing a list
frames:
  - caption: Start with a **total** of zero.
    code: |
      total = 0
      for x in xs:
          total += x
    lang: python
    highlight: [1]
  - caption: Add each item in turn.
    code: |
      total = 0
      for x in xs:
          total += x
    highlight: [2, 3]
  - caption: Here's what happens with `[3, 4, 5]`.
    table: |
      | step | x | total |
      |---|---|---|
      | 1 | 3 | 3 |
      | 2 | 4 | 7 |
      | 3 | 5 | 12 |
  - caption: Done.
    text: The loop visits each item once, so it takes time in proportion to the list's length.
```

```cases
title: Compound interest in practice
cases:
  - name: Savings
    body: Interest earns interest, so a pot grows faster each year.
  - name: Credit card
    body: The same maths works **against** you when you owe.
  - name: Inflation
    body: Prices compound too; real growth is the gap between the two rates.
```

```sim
title: Compound growth
describe: How a pot grows with a yearly rate.
inputs:
  - id: start
    label: Starting pot
    kind: slider
    min: 0
    max: 10000
    step: 500
    value: 1000
    unit: £
  - id: rate
    label: Yearly rate
    kind: choice
    options:
      - value: 2
        label: 2%
      - value: 5
        label: 5%
      - value: 8
        label: 8%
    value: 5
  - id: monthly
    label: Add £100 a month
    kind: toggle
    value: false
compute:
  add: "monthly ? 1200 : 0"
  after10: start * pow(1 + rate / 100, 10) + add * (pow(1 + rate / 100, 10) - 1) / (rate / 100)
outputs:
  - kind: number
    label: After 10 years
    value: after10
    unit: £
    digits: 0
  - kind: bar
    label: Growth against the start
    value: after10 - start
    max: after10
  - kind: table
    label: Year by year
    rows:
      var: year
      from: 0
      to: 4
      step: 1
    columns:
      - label: Pot
        value: round(start * pow(1 + rate / 100, year))
  - kind: line
    label: Over 30 years
    x:
      var: t
      from: 0
      to: 30
      steps: 30
      label: years
    y: start * pow(1 + rate / 100, t)
    y_label: pot
presets:
  - name: Cautious
    set:
      rate: 2
    note: Slow and steady.
  - name: Surprise
    set:
      rate: 8
      start: 10000
    note: At 8% the pot doubles about every nine years.
    surprise: true
```
