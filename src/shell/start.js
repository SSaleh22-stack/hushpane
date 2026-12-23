'use strict';

app.onIcons(useIcons);
app.icons().then(useIcons);
app.onState(render);
app.get().then(render);
