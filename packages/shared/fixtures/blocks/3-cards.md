# Cards: table, progress, list

```card
{"kind":"table","title":"Budget","columns":[{"key":"cat","label":"Category"},{"key":"spent","label":"Spent","format":"gbp"},{"key":"left","label":"Left","format":"gbp","tone":true}],
 "rows":[{"cat":"Groceries","spent":312.4,"left":87.6},{"cat":"Eating out","spent":210,"left":-10},{"cat":"Transport","spent":96,"left":54},{"cat":"Bills","spent":640,"left":0},{"cat":"Fun","spent":120,"left":30},{"cat":"Kids","spent":180,"left":20},{"cat":"Home","spent":75,"left":125},{"cat":"Gifts","spent":40,"left":60},{"cat":"Health","spent":30,"left":20},{"cat":"Other","spent":15,"left":35}],
 "totals":{"spent":1718.4,"left":421.6}}
```

```card
{"kind":"progress","title":"Goals","items":[{"label":"House fund","value":18200,"max":25000,"format":"gbp","note":"On track for June"},{"label":"Holiday","value":2600,"max":2400,"format":"gbp"},{"label":"Books","value":7,"max":12,"suffix":"books"}]}
```

```card
{"kind":"progress","style":"steps","items":[{"label":"Couch to 5k","steps":9,"current":4}]}
```

```card
{"kind":"list","title":"Who owes what","format":"gbp","items":[{"title":"Ada Lovelace","subtitle":"Dinner","value":24.5,"sub":"2 days","say":"Remind Ada"},{"title":"Grace Hopper","initials":"GH","value":12}]}
```
