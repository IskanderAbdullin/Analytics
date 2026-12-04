using System.Globalization;
using System.Numerics;
using System.Runtime.InteropServices;
using System.Text.Json;

static class Probe
{
    static readonly BigInteger Max = (BigInteger.One << 96) - 1;
    static readonly BigInteger Scale = BigInteger.Pow(10, 28);
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static decimal Make(BigInteger c, int s)
    {
        if (c < 0 || c > Max || s < 0 || s > 28) throw new ArgumentException();
        uint Part(int shift) => (uint)((c >> shift) & uint.MaxValue);
        return new decimal(unchecked((int)Part(0)), unchecked((int)Part(32)),
            unchecked((int)Part(64)), false, (byte)s);
    }
    static BigInteger Units(decimal v)
    {
        var b = decimal.GetBits(v);
        if ((b[3] & int.MinValue) != 0) throw new ArgumentException("negative");
        var c = (BigInteger)(uint)b[0] + ((BigInteger)(uint)b[1] << 32) + ((BigInteger)(uint)b[2] << 64);
        return c * BigInteger.Pow(10, 28 - ((b[3] >> 16) & 255));
    }
    static (BigInteger error, BigInteger witness) Closest(BigInteger num, BigInteger den)
    {
        BigInteger? best = null;
        BigInteger witness = 0;
        for (int s = 0; s <= 28; ++s)
        {
            BigInteger g = BigInteger.Pow(10, 28 - s);
            BigInteger q = BigInteger.Divide(num, den * g);
            foreach (BigInteger c in new[] { BigInteger.Min(Max, q), BigInteger.Min(Max, q + 1) })
            {
                BigInteger v = c * g, e = BigInteger.Abs(v * den - num);
                if (best is null || e < best.Value) { best = e; witness = v; }
            }
        }
        return (best ?? throw new InvalidOperationException(), witness);
    }
    static string S(decimal d) => d.ToString(Inv);
    static string F(BigInteger u) => (u / Scale).ToString(Inv) + "." + (u % Scale).ToString("D28", Inv);
    static int checks, mul, div, mulDiff, divDiff, exact, jsonChecks, jsonDiff;
    static readonly List<object> MulExamples = new(), DivExamples = new(), JsonExamples = new();
    static void Check(string op, decimal a, decimal b, decimal actual, BigInteger n, BigInteger d)
    {
        if (d <= 0 || n < 0 || n > Max * Scale * d) throw new InvalidOperationException("fixture range");
        var (best, witness) = Closest(n,d);
        var err = BigInteger.Abs(Units(actual) * d - n);
        if (err < best) throw new InvalidOperationException("oracle missed a representable runtime value");
        if (best == 0) { exact++; if (err != 0) throw new InvalidOperationException("exact result changed"); }
        checks++;
        bool isMul = op == "*";
        if (isMul) mul++; else div++;
        if (err == best) return;
        if (isMul) mulDiff++; else divDiff++;
        var list = isMul ? MulExamples : DivExamples;
        if (list.Count < 8) list.Add(new {a=S(a),b=S(b),actual=S(actual),nearest=F(witness),
            actual_error_numerator=err.ToString(Inv),best_error_numerator=best.ToString(Inv),denominator=d.ToString(Inv)});
    }
    static void JsonRoundTrip(decimal a)
    {
        string raw = JsonSerializer.Serialize(a);
        using var doc = JsonDocument.Parse(raw);
        decimal b = doc.RootElement.GetDecimal();
        jsonChecks++;
        if (raw != S(a) || !decimal.GetBits(a).SequenceEqual(decimal.GetBits(b)))
        {
            jsonDiff++;
            if (JsonExamples.Count < 8) JsonExamples.Add(new {value=S(a),raw,parsed=S(b),same_bits=decimal.GetBits(a).SequenceEqual(decimal.GetBits(b))});
        }
    }
    static void Main()
    {
        for (int s=1; s<=28; ++s)
        for (int k=2; k<=32; ++k)
        for (int delta=-4;delta<=4;++delta)
        {
            BigInteger c=Max/k+delta;
            decimal a=Make(c,s), b=k, actual=a*b;
            Check("*",a,b,actual,Units(a)*k,1);
            JsonRoundTrip(actual);
        }
        for (int s=1;s<=28;++s)
        for (int i=0;i<=16;++i)
        for (int j=-4;j<=4;++j)
        {
            decimal a=Make(Max-i,0), b=Make(BigInteger.Pow(10,s)+j,s-1);
            decimal actual=a/b;
            Check("/",a,b,actual,Units(a)*Scale,Units(b));
            JsonRoundTrip(actual);
        }
        foreach (int s in Enumerable.Range(0,29))
        {
            JsonRoundTrip(Make(1,s));
            JsonRoundTrip(Make(10,s));
            JsonRoundTrip(Make(Max,s));
        }
        Console.WriteLine(JsonSerializer.Serialize(new {runtime=RuntimeInformation.FrameworkDescription,
            version=Environment.Version.ToString(),os=RuntimeInformation.OSDescription,checks,mul,div,exact,
            mul_non_nearest=mulDiff,div_non_nearest=divDiff,json_checks=jsonChecks,json_differences=jsonDiff,
            multiplication_examples=MulExamples,division_examples=DivExamples,json_examples=JsonExamples}));
    }
}
