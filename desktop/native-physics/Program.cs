if(args.Length!=3||args[0]!="--serve")
    throw new ArgumentException("NativePhysics --serve <installed halo3.dll> <collision assets>");
NativeSession.Serve(args[1],args[2]);
