# Cards: jobs, kv, stats, approval

```card
{"kind":"jobs","app":"Jobs","module":"Scan","title":"New matches","subtitle":"3 since yesterday","show":2,"items":[
 {"id":"j1","title":"Senior iOS Engineer","company":"Acme","location":"London","pay":"£95k","posted":"2d ago","score":4.6,"reason":"Swift and SwiftUI daily; fintech.","breakdown":{"skills":4.8,"pay":4.2,"commute":4.5},"url":"https://example.com/j1"},
 {"id":"j2","title":"Mobile Lead","company":"Globex","location":"Remote","score":3.9,"whyNot":"Mostly React Native.","actions":[{"label":"Save","say":"Save the Globex job"}]},
 {"id":"j3","title":"Staff Engineer","company":"Initech","location":"London","score":4.1}
]}
```

```card
{"kind":"kv","title":"Pay day","format":"gbp","items":[["Salary",3000],["Pension",-250],{"label":"ISA","value":500,"say":"Show my ISA"},{"label":"Note","value":"Paid on the 25th"}]}
```

```card
{"kind":"stats","title":"This month","items":[{"label":"Spent","value":1834.2,"format":"gbp","delta":"+12% vs last"},{"label":"Saved","value":640,"format":"gbp","delta":{"text":"-5%","dir":"down"}},{"label":"Workouts","value":11,"sub":"of 12"},{"label":"Sleep","value":7.4,"sub":"hours avg"}]}
```

```card
{"kind":"approval","app":"Money","title":"Move £500 to savings?","detail":"From Current to the house fund.","rows":[["Amount","£500"],["When","Today"]],"expires":"in 2 hours","actions":[{"label":"Approve","act":"fixture-approve"},{"label":"Deny","act":"fixture-deny"}]}
```
