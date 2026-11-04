// Diagnostic collision export, same BSP/instance triangulation as MapEffects.ExportMapCollision.
internal static class CollisionExport {
    public static object Write(TagTool.Cache.GameCache tt, Stream stream, TagTool.Cache.CachedTag scenarioTag, string output)
    {
        var scenario=tt.Deserialize<TagTool.Tags.Definitions.Scenario>(stream,scenarioTag);
        var positions=new List<float>();var indices=new List<uint>();var materials=new List<short>();var flags=new List<byte>();var sources=new List<byte>();
        int flipped=0,planeMismatch=0,degenerate=0,instances=0,structureSurfaces=0,instanceSurfaces=0;
        void Add(TagTool.Geometry.BspCollisionGeometry.CollisionGeometry geometry,List<TagTool.Tags.Definitions.ScenarioStructureBsp.CollisionMaterial> collisionMaterials,Func<float,float,float,float[]> transform,byte source)
        {
            var baseVertex=positions.Count/3;
            foreach(var v in geometry.Vertices)positions.AddRange(transform(v.Point.X,v.Point.Y,v.Point.Z));
            for(int s=0;s<geometry.Surfaces.Count;s++)
            {
                var surface=geometry.Surfaces[s];var polygon=new List<int>();int edge=surface.FirstEdge,guard=0;
                do{var e=geometry.Edges[edge];if(e.LeftSurface==s){polygon.Add(e.StartVertex);edge=e.ForwardEdge;}else{polygon.Add(e.EndVertex);edge=e.ReverseEdge;}}while(edge!=surface.FirstEdge&&++guard<256);
                if(polygon.Count<3||guard>=256){degenerate++;continue;}
                // Polygon normal in world space against the (possibly negated) plane normal.
                float[] P(int i)=>new[]{positions[(baseVertex+i)*3],positions[(baseVertex+i)*3+1],positions[(baseVertex+i)*3+2]};
                double nx=0,ny=0,nz=0;for(int i=0;i<polygon.Count;i++){var a=P(polygon[i]);var b=P(polygon[(i+1)%polygon.Count]);nx+=(a[1]-b[1])*(a[2]+b[2]);ny+=(a[2]-b[2])*(a[0]+b[0]);nz+=(a[0]-b[0])*(a[1]+b[1]);}
                var raw=surface.Plane;var plane=geometry.Planes[raw&0x7fff].Value;var negate=(raw&0x8000)!=0||((byte)surface.Flags&0x80)!=0;
                var p=transform(plane.I,plane.J,plane.K);var o=transform(0,0,0);double px=p[0]-o[0],py=p[1]-o[1],pz=p[2]-o[2];if(negate){px=-px;py=-py;pz=-pz;}
                var agree=nx*px+ny*py+nz*pz;if(agree<0){polygon.Reverse();flipped++;}
                if(Math.Abs(agree)<1e-12)planeMismatch++;
                var m=surface.MaterialIndex;var global=(short)(m>=0&&m<collisionMaterials.Count?collisionMaterials[m].RuntimeGlobalMaterialIndex:-1);
                for(int i=1;i+1<polygon.Count;i++){indices.Add((uint)(baseVertex+polygon[0]));indices.Add((uint)(baseVertex+polygon[i]));indices.Add((uint)(baseVertex+polygon[i+1]));materials.Add(global);flags.Add((byte)surface.Flags);sources.Add(source);}
                if(source==0)structureSurfaces++;else instanceSurfaces++;
            }
        }
        foreach(var entry in scenario.StructureBsps)
        {
            var bsp=tt.Deserialize<TagTool.Tags.Definitions.ScenarioStructureBsp>(stream,entry.StructureBsp);
            var resource=tt.ResourceCache.GetStructureBspTagResources(bsp.CollisionBspResource)??throw new InvalidDataException("Missing collision resource");
            foreach(var geometry in resource.CollisionBsps)Add(geometry,bsp.CollisionMaterials,(x,y,z)=>new[]{x,y,z},0);
            foreach(var instance in bsp.InstancedGeometryInstances)
            {
                if(instance.DefinitionIndex<0||instance.DefinitionIndex>=resource.InstancedGeometry.Count)continue;
                var m=instance.Matrix;var k=instance.Scale;instances++;
                Add(resource.InstancedGeometry[instance.DefinitionIndex].CollisionInfo,bsp.CollisionMaterials,(x,y,z)=>new[]{k*(x*m.m11+y*m.m21+z*m.m31)+m.m41,k*(x*m.m12+y*m.m22+z*m.m32)+m.m42,k*(x*m.m13+y*m.m23+z*m.m33)+m.m43},1);
            }
        }
        var file="collision-surfaces.bin";
        using(var w=new BinaryWriter(File.Create(Path.Combine(output,file))))
        {
            foreach(var v in positions)w.Write(v);foreach(var i in indices)w.Write(i);foreach(var m in materials)w.Write(m);foreach(var f in flags)w.Write(f);foreach(var s in sources)w.Write(s);
            var length=positions.Count*4+indices.Count*4+materials.Count*2+flags.Count+sources.Count;while(length%4!=0){w.Write((byte)0);length++;}
        }
        Console.WriteLine($"Map collision: {positions.Count/3} vertices, {materials.Count} triangles, {structureSurfaces} structure + {instanceSurfaces} instance surfaces ({instances} instances), {flipped} rewound, {planeMismatch} edge-on, {degenerate} degenerate");
        return new{file,schema="halo3-map-collision/v1",vertexCount=positions.Count/3,triangleCount=materials.Count,instances,structureSurfaces,instanceSurfaces,rewound=flipped,degenerate,
            source="BSP collision resource CollisionBsps + InstancedGeometry[definition].CollisionInfo, scenario structure BSP collision materials RuntimeGlobalMaterialIndex"};
    }
}
