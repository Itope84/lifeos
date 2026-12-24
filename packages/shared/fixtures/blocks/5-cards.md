# Cards: files, controls, edge cases

```card
{"kind":"files","title":"Your CV pack","items":[{"name":"CV - Monzo.pdf","type":"PDF","size":"84 KB","url":"https://example.com/cv.pdf"},{"name":"Cover letter.docx","type":"Word","meta":"Draft"}]}
```

```card
{"kind":"controls","app":"Home","title":"Living room","items":[
 {"type":"toggle","label":"Lights","sub":"3 bulbs","on":true,"sayOff":"Turn the living room lights off"},
 {"type":"segmented","label":"Scene","options":["Relax","Bright","Film"],"value":"Relax","say":"Set the living room to {value}"},
 {"type":"stepper","label":"Heating","value":20,"min":15,"max":25,"step":0.5,"unit":"°C","say":"Set the heating to {value}"},
 {"type":"checklist","label":"Before bed","items":[{"label":"Lock the door","checked":true},{"label":"Lights off"}]}]}
```

```card
{"kind":"list","title":"Nothing here","empty":"No one owes you anything.","items":[]}
```

```card
{"kind":"kv","title":"With buttons","items":[["Status","Ready"]],"actions":[{"label":"Do it","say":"Do it"},{"label":"Docs","url":"https://example.com"}],"link":{"url":"https://example.com/more","label":"More"}}
```

```card
{"kind":"weather","title":"An unknown kind","items":[]}
```
