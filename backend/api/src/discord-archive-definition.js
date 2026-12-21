export const seasonArchiveCommandDefinition={type:1,name:'archive',description:'Manage finalized Zenith season archives.',options:[
 {type:1,name:'status',description:'Check an EOS archive request.',options:[{type:3,name:'season',description:'Season ID',required:true,max_length:120}]},
 {type:1,name:'publish',description:'Request delivery of an already-finalized archive.',options:[{type:3,name:'season',description:'Season ID',required:true,max_length:120},{type:5,name:'confirm',description:'Confirm archive delivery only',required:true}]},
 {type:1,name:'weekly-status',description:'Check the weekly archive schedule.'}
]};
