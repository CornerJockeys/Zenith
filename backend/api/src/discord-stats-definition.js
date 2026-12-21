const choices=values=>values.map(value=>({name:value,value}));
export const personalStatsCommandDefinition={
 type:1,name:'stats',description:'Privately export your Zenith statistics.',
 options:[{type:1,name:'export',description:'Download your own match or reviewed scrim history.',options:[
  {type:3,name:'season',description:'Season ID shown in My Zenith',required:true,max_length:120},
  {type:3,name:'data',description:'Match rounds or reviewed scrim sessions',required:true,choices:choices(['match','scrim'])},
  {type:3,name:'format',description:'File format',required:true,choices:choices(['csv','json'])},
  {type:3,name:'division',description:'Required for matches; omit for scrims',required:false,max_length:120},
  {type:3,name:'stage',description:'Required for matches; omit for scrims',required:false,choices:choices(['regular','playoffs','event'])},
  {type:3,name:'policy',description:'Required for scrims; omit for matches',required:false,choices:choices(['competitive','casual'])}
 ]}]
};
