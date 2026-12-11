// Port of desktop/web/halo3-mopp-ray.js: the original MOPP ray candidate walk (native 3f10e0/44a250) over the
// authored bytecode. The visit callback may shorten the collector fraction; terminal keys are candidates.
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;


namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class MoppCode { public byte[] Data = Array.Empty<byte>(); public double OffsetI, OffsetJ, OffsetK, OffsetW; }

    internal static class MoppRay
    {
        sealed class State { public float[] Offset = new float[3]; public float Scale; public uint Terminal; public State Clone() => new State { Offset = Copy(Offset), Scale = Scale, Terminal = Terminal }; }

        // visit(terminal, fraction) returns the new fraction (<= the current one) or null to keep it.
        public static List<uint> Enumerate(MoppCode mopp, float[] start, float[] end, float maxFraction, Func<uint, float, float?> visit)
        {
            var data = mopp.Data; float scale = Mul(mopp.OffsetW, 1.0 / 65536), inverse = Div(1, mopp.OffsetW); var result = new List<uint>();
            var o = new[] { mopp.OffsetI, mopp.OffsetJ, mopp.OffsetK };
            float[] Normalize(float[] p) => new[] { Mul(Sub(p[0], o[0]), scale), Mul(Sub(p[1], o[1]), scale), Mul(Sub(p[2], o[2]), scale) };
            int steps = 0; float fraction = F(maxFraction);
            if (float.IsNaN(fraction) || float.IsInfinity(fraction) || fraction < 0 || fraction > 1) throw new ArgumentOutOfRangeException("Native MOPP collector fraction required");
            var worldStart = new[] { F(start[0]), F(start[1]), F(start[2]) }; var worldEnd = new[] { F(end[0]), F(end[1]), F(end[2]) };
            float[] Mix(float[] a, float[] b, float t) => new[] { Add(Mul(Sub(1, t), a[0]), Mul(t, b[0])), Add(Mul(Sub(1, t), a[1]), Mul(t, b[1])), Add(Mul(Sub(1, t), a[2]), Mul(t, b[2])) };
            float[] ShortenedEnd(State state) { var m = Mix(worldStart, worldEnd, fraction); return new[] { Sub(Mul(Sub(m[0], o[0]), state.Scale), state.Offset[0]), Sub(Mul(Sub(m[1], o[1]), state.Scale), state.Offset[1]), Sub(Mul(Sub(m[2], o[2]), state.Scale), state.Offset[2]) }; }
            int Byte(int p) { if (p < 0 || p >= data.Length) throw new ArgumentOutOfRangeException("MOPP bytecode address out of range"); return data[p]; }
            uint Be(int p, int n) { uint v = 0; for (int i = 0; i < n; i++) v = unchecked(v * 256 + (uint)Byte(p + i)); return v; }

            void Walk(int pc, State state, float[] a, float[] b, int chunk, int depth)
            {
                if (depth > 256) throw new ArgumentOutOfRangeException("MOPP recursion limit");
                state = state.Clone();
                for (; ; )
                {
                    if (++steps > 1000000) throw new ArgumentOutOfRangeException("MOPP instruction limit");
                    int op = Byte(pc);
                    if (op == 0) return;
                    if (op >= 1 && op <= 4)
                    {
                        int[] shift = { Byte(pc + 1), Byte(pc + 2), Byte(pc + 3) }; int factor = 1 << op;
                        for (int i = 0; i < 3; i++) { a[i] = Mul(Sub(a[i], shift[i]), factor); b[i] = Mul(Sub(b[i], shift[i]), factor); state.Offset[i] = Mul(Add(state.Offset[i], shift[i]), factor); }
                        state.Scale = Mul(state.Scale, factor); pc += 4; continue;
                    }
                    if (op >= 5 && op <= 7) { int n = op - 4; pc += 1 + n + (int)Be(pc + 1, n); continue; }
                    if (op == 9 || op == 10) { int n = op - 8; state.Terminal = unchecked(state.Terminal + Be(pc + 1, n)); pc += n + 1; continue; }
                    if (op == 11) { state.Terminal = Be(pc + 1, 4); pc += 5; continue; }
                    if (op == 12) { chunk = (int)Be(pc + 1, 2); pc = chunk * 512; continue; }
                    if (op == 13) { pc += 5; continue; }
                    if (op >= 0x30 && op <= 0x53)
                    {
                        uint key = op < 0x50 ? (uint)(op - 0x30) : Be(pc + 1, op - 0x4f);
                        uint terminal = unchecked((state.Terminal + key) | ((uint)chunk << 8));
                        result.Add(terminal);
                        var next = visit(terminal, fraction);
                        if (next.HasValue) { float value = F(next.Value); if (float.IsNaN(value) || float.IsInfinity(value) || value < 0 || value > fraction) throw new ArgumentOutOfRangeException("Native MOPP collector fraction must not increase"); fraction = value; }
                        return;
                    }
                    if (op >= 0x60 && op <= 0x6b) throw new NotSupportedException("MOPP property commands require native shape-consumer state");
                    if (op >= 0x26 && op <= 0x2b)
                    {
                        bool wide = op >= 0x29; int axis = op - (wide ? 0x29 : 0x26);
                        float lo, hi;
                        if (wide) { lo = Sub(Mul(Mul(Be(pc + 1, 3), inverse), state.Scale), state.Offset[axis]); hi = Sub(Mul(Mul(Be(pc + 4, 3), inverse), state.Scale), state.Offset[axis]); pc += 7; }
                        else { lo = Byte(pc + 1); hi = Byte(pc + 2); pc += 3; }
                        float x = a[axis], y = b[axis]; bool increasing = y > x;
                        if (increasing ? (lo > y || x > hi) : (lo > x || y > hi)) return;
                        var oldA = a; var oldB = b; float dx = Sub(x, hi), dy = Sub(y, hi);
                        if (Mul(dy, dx) < 0) { var p = Mix(oldA, oldB, Div(dx, Sub(dx, dy))); if (increasing) b = p; else a = p; }
                        float lx = Sub(x, lo), ly = Sub(y, lo);
                        if (Mul(ly, lx) < 0) { var p = Mix(oldA, oldB, Div(lx, Sub(lx, ly))); if (increasing) a = p; else b = p; }
                        continue;
                    }
                    if ((op >= 0x10 && op <= 0x1c) || (op >= 0x20 && op <= 0x25))
                    {
                        float x, y; double lo, hi; int left = 0, right, axis = 999;
                        if (op >= 0x20 && op <= 0x22) { axis = op - 0x20; x = a[axis]; y = b[axis]; hi = Byte(pc + 1); lo = hi + 1; right = Byte(pc + 2); pc += 3; }
                        else if (op >= 0x23) { axis = op - 0x23; x = a[axis]; y = b[axis]; lo = Byte(pc + 1); hi = Byte(pc + 2); left = (int)Be(pc + 3, 2); right = (int)Be(pc + 5, 2); pc += 7; }
                        else
                        {
                            lo = Byte(pc + 1); hi = Byte(pc + 2); right = Byte(pc + 3); pc += 4;
                            if (op <= 0x12) { axis = op - 0x10; x = a[axis]; y = b[axis]; }
                            else
                            {
                                float Project(float[] p)
                                {
                                    switch (op)
                                    {
                                        case 0x13: return Add(p[2], p[1]); case 0x14: return Sub(p[1], p[2]);
                                        case 0x15: return Add(p[2], p[0]); case 0x16: return Sub(p[0], p[2]);
                                        case 0x17: return Add(p[1], p[0]); case 0x18: return Sub(p[0], p[1]);
                                        case 0x19: return Add(Add(p[1], p[0]), p[2]); case 0x1a: return Sub(Add(p[1], p[0]), p[2]);
                                        case 0x1b: return Add(Sub(p[0], p[1]), p[2]); default: return Sub(Sub(p[0], p[1]), p[2]);
                                    }
                                }
                                x = Project(a); y = Project(b);
                                int bias = op == 0x14 || op == 0x16 || op == 0x18 ? 255 : op == 0x1a || op == 0x1b ? 255 : op == 0x1c ? 510 : 0;
                                int factor = op >= 0x19 ? 3 : 2; lo = lo * factor - bias; hi = hi * factor - bias;
                            }
                        }
                        if (hi > y && hi > x) { pc += left; continue; }
                        if (x > lo && y > lo) { pc += right; continue; }
                        float lx = Sub(x, lo), ly = Sub(y, lo), hx = Sub(x, hi), hy = Sub(y, hi);
                        if (ly > lx)
                        {
                            var nearEnd = Mul(ly, lx) < 0 ? Mix(a, b, Div(lx, Sub(lx, ly))) : Copy(b);
                            Walk(pc + left, state, Copy(a), nearEnd, chunk, depth + 1);
                            if (Mul(hy, hx) < 0) a = Mix(a, b, Div(hx, Sub(hx, hy)));
                            if (fraction < 1) { b = ShortenedEnd(state); if (axis < 3 && hi > b[axis]) return; }
                            pc += right;
                        }
                        else
                        {
                            var nearEnd = Mul(hy, hx) < 0 ? Mix(a, b, Div(hx, Sub(hx, hy))) : Copy(b);
                            Walk(pc + right, state, Copy(a), nearEnd, chunk, depth + 1);
                            if (Mul(ly, lx) < 0) a = Mix(a, b, Div(lx, Sub(lx, ly)));
                            if (fraction < 1) { b = ShortenedEnd(state); if (axis < 3 && b[axis] > lo) return; }
                            pc += left;
                        }
                        continue;
                    }
                    throw new NotSupportedException("Unsupported native MOPP opcode 0x" + op.ToString("x"));
                }
            }
            Walk(0, new State { Offset = new float[3], Scale = scale, Terminal = 0 }, Normalize(start), Normalize(end), 0, 0);
            return result;
        }
    }
}
